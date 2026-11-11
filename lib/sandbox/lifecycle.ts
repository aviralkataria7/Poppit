import 'server-only';
import path from 'node:path';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { storageFolder, uploadFile } from '@/lib/storage/imagekit';
import { listCampaignArtifacts, saveArtifacts } from '@/lib/orchestration/store';
import { cancelPlan } from '@/lib/orchestration/service';
import { ACTIVE_PLAN_STATUSES } from '@/lib/orchestration/types';
import { ensureSandbox, getSandboxRecord, SANDBOX_DIRS } from './manager';
import { browserProvider, killComputer, sleepIdleComputers, syncComputerState } from './computer';
import { listFilesRecursive, mimeFor, readBytes } from './files';
import { allCampaignFiles } from './campaign-files';

// Campaign-level sandbox housekeeping, run by the background worker:
//   listActiveSandboxCampaigns  records sandboxes that paused themselves when idle (cron)
//   saveCampaignFilesAndKill    when a campaign ends: stop its plans, save its files, kill the sandbox

const CAMPAIGNS = 'campaigns';
const MAX_FILES_SAVED = 200;

/** Checks every running sandbox against E2B and records the real state. Returns how many it checked. */
export async function listActiveSandboxCampaigns(): Promise<number> {
  const snap = await getAdminDb().collection(CAMPAIGNS).where('sandbox.state', '==', 'running').limit(200).get();
  await sleepIdleComputers().catch(() => 0);
  await Promise.all(snap.docs.map((d) => syncComputerState(d.id).catch(() => null)));
  return snap.size;
}

/**
 * Ends a campaign: cancels its active plans, uploads the files in /campaign (output, assets and
 * research) to ImageKit as campaign artifacts, kills the sandbox and marks the campaign ended.
 * Safe to retry: files already saved are skipped.
 */
export async function saveCampaignFilesAndKill(uid: string, campaignId: string): Promise<{ saved: number; killed: boolean }> {
  const ref = getAdminDb().collection(CAMPAIGNS).doc(campaignId);
  const campaign = await ref.get();
  if (!campaign.exists || campaign.get('ownerId') !== uid) throw new Error('Campaign not found.');
  if (campaign.get('status') === 'ended') return { saved: 0, killed: false };

  // Stop the campaign's work first, so no agent uses the sandbox while it is being emptied.
  const plans = await getAdminDb().collection('users').doc(uid).collection('plans').where('campaignId', '==', campaignId).get();
  for (const plan of plans.docs) {
    if (ACTIVE_PLAN_STATUSES.includes(plan.get('status'))) await cancelPlan(uid, plan.id);
  }

  let saved = 0;
  const { id, state } = await getSandboxRecord(campaignId);
  // Only the E2B desktop has a /campaign folder to save; local Chrome keeps no files.
  if (browserProvider() === 'e2b' && id && state !== 'killed') {
    const sandbox = await ensureSandbox(campaignId);
    const already = new Set((await listCampaignArtifacts(uid, campaignId)).filter((a) => !a.taskId && a.sandboxPath).map((a) => a.sandboxPath));
    const files = (await Promise.all(Object.values(SANDBOX_DIRS).map((dir) => listFilesRecursive(sandbox, dir)))).flat();
    for (const file of files.filter((f) => !already.has(f)).slice(0, MAX_FILES_SAVED)) {
      try {
        const bytes = await readBytes(sandbox, file);
        const mimeType = mimeFor(file);
        const stored = await uploadFile({ data: bytes, name: path.posix.basename(file), folder: storageFolder(uid, campaignId, 'files'), mimeType, tags: ['campaign-end'] });
        await saveArtifacts(uid, { campaignId, planId: null, taskId: null, runId: null, agentType: null }, [
          {
            type: mimeType.startsWith('image/') ? 'image' : 'file',
            name: path.posix.basename(file),
            url: stored.url,
            sandboxPath: file,
            mimeType,
            metadata: { folder: path.posix.dirname(file), savedAt: new Date().toISOString() },
          },
        ]);
        saved++;
      } catch (error) {
        console.error(`Saving ${file} from campaign ${campaignId} failed:`, error);
      }
    }
  }

  // Local computer: the /campaign folder lives in the database; save those files the same way.
  if (browserProvider() === 'local') {
    const already = new Set((await listCampaignArtifacts(uid, campaignId)).filter((a) => !a.taskId && a.sandboxPath).map((a) => a.sandboxPath));
    for (const file of (await allCampaignFiles(campaignId)).filter((f) => !already.has(f.path)).slice(0, MAX_FILES_SAVED)) {
      try {
        const name = path.posix.basename(file.path);
        const mimeType = mimeFor(file.path);
        const stored = await uploadFile({ data: new TextEncoder().encode(file.content), name, folder: storageFolder(uid, campaignId, 'files'), mimeType, tags: ['campaign-end'] });
        await saveArtifacts(uid, { campaignId, planId: null, taskId: null, runId: null, agentType: null }, [
          { type: 'file', name, url: stored.url, sandboxPath: file.path, mimeType, metadata: { folder: path.posix.dirname(file.path), savedAt: new Date().toISOString() } },
        ]);
        saved++;
      } catch (error) {
        console.error(`Saving ${file.path} from campaign ${campaignId} failed:`, error);
      }
    }
  }

  await killComputer(campaignId);
  await ref.update({ status: 'ended', endedAt: Timestamp.now() });
  return { saved, killed: Boolean(id) };
}
