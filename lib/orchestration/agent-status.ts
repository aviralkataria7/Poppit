import 'server-only';
import { FieldPath, type Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { liveDocs } from '@/lib/firestore-live';
import { browserProvider } from '@/lib/sandbox/computer';
import { localChromeVisible } from '@/lib/sandbox/local-chrome';
import { getArtifacts, listCampaignTasks } from './store';
import { SPECIALIST_IDS, type AgentStatus, type CampaignAgentStatus, type SandboxState, type SpecialistId, type Task } from './types';

// The live status of each agent in a campaign, computed on every request from live Firestore data. This is
// the single source for the office, the roster, the status popovers and the Computer tab, so the
// UI never shows a stale or made-up status.
//
// Each agent shows its most relevant task: one that needs the user first, then one in progress,
// then one coming up, then the most recent finished one.

const RANK: Partial<Record<Task['status'], number>> = {
  waiting_for_user: 0,
  needs_input: 1,
  running: 2,
  queued: 3,
  failed: 4,
  expired: 4,
  pending: 5,
  done: 6,
};

const recency = (t: Task) => t.startedAt ?? t.lastRunAt ?? t.createdAt;

function pickTask(tasks: Task[]): Task | null {
  const candidates = tasks.filter((t) => RANK[t.status] !== undefined);
  if (candidates.length === 0) return null;
  return candidates.sort((a, b) => RANK[a.status]! - RANK[b.status]! || (a.status === 'pending' ? a.scheduledAt - b.scheduledAt : recency(b) - recency(a)))[0];
}

/** Returns null if the campaign doesn't exist or isn't this user's. */
export async function getCampaignAgentStatus(uid: string, campaignId: string): Promise<CampaignAgentStatus | null> {
  // Polled every few seconds while an agent works, so the campaign, its tasks and their artifacts
  // all come from listeners (lib/firestore-live.ts) instead of being re-read on every request.
  const [campaign] = await liveDocs(`campaign:${campaignId}`, getAdminDb().collection('campaigns').where(FieldPath.documentId(), '==', campaignId));
  if (!campaign || campaign.get('ownerId') !== uid) return null;

  const tasks = await listCampaignTasks(uid, campaignId, { live: true });
  const picked = new Map<SpecialistId, Task | null>(SPECIALIST_IDS.map((id) => [id, pickTask(tasks.filter((t) => t.agentType === id))]));
  const artifacts = await getArtifacts(uid, [...picked.values()].flatMap((t) => (t && (t.status === 'done' || t.status === 'pending') ? t.artifactIds : [])), { live: true });

  const lock = campaign.get('sandbox.lock') as { kind: 'agent' | 'user'; agentType: SpecialistId | null; expiresAt: Timestamp } | null | undefined;
  const liveLock = lock && lock.expiresAt.toMillis() > Date.now() ? lock : null;

  const agents: AgentStatus[] = SPECIALIST_IDS.map((agentType) => {
    const task = picked.get(agentType) ?? null;
    if (!task) {
      return { agentType, status: 'idle', task: null, currentStep: null, startedAt: null, finishedAt: null, waitingFor: null, error: null, summary: null, artifactCount: 0, artifacts: [] };
    }
    const own = artifacts.filter((a) => a.taskId === task.id);
    const active = task.status === 'running' || task.status === 'waiting_for_user';
    return {
      agentType,
      status: task.status,
      task: { id: task.id, planId: task.planId, title: task.title },
      currentStep: active ? task.currentStep : null,
      startedAt: active ? task.startedAt : null,
      finishedAt: active ? null : task.lastRunAt,
      waitingFor: task.status === 'waiting_for_user' ? task.waitingFor : null,
      error: task.status === 'failed' || task.status === 'expired' ? task.error : null,
      summary: task.summary ?? (task.output ? task.output.replace(/[#*_`>]/g, '').split('\n').find((l) => l.trim())?.slice(0, 220) ?? null : null),
      artifactCount: task.artifactIds.length,
      artifacts: own.slice(0, 6),
    };
  });

  return {
    campaignId,
    sandbox: {
      state: (campaign.get('sandbox.state') as SandboxState | undefined) ?? 'none',
      lockedBy: liveLock?.kind ?? null,
      agentType: liveLock?.kind === 'agent' ? liveLock.agentType : null,
      // A visible Chrome window on this Mac already shows everything; the live view is for a
      // browser you can't see (E2B, headless, or Poppit running on a server).
      liveView: !(browserProvider() === 'local' && localChromeVisible()),
    },
    agents,
    now: Date.now(),
  };
}
