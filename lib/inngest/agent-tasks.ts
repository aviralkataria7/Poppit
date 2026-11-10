import { inngest } from './client';
import { CRON_BATCH, findStuckTasks, queueDueTasks, toExecuteEvent } from '@/lib/orchestration/scheduler';
import {
  abandonRunAndReport,
  agentHolder,
  doWork,
  expireRun,
  finishRun,
  postponeRun,
  prepareRun,
  resumeWork,
  reviewWork,
  updatePlanProgress,
  USER_ACTION_TTL_MS,
  type Revision,
  type WorkResult,
} from '@/lib/orchestration/runner';
import { claimRun } from '@/lib/orchestration/store';
import { acquireSandboxLock, releaseSandboxLock } from '@/lib/sandbox/lock';
import { listActiveSandboxCampaigns, saveCampaignFilesAndKill } from '@/lib/sandbox/lifecycle';
import { TASK_EXECUTE_EVENT, TASK_USER_DONE_EVENT, CAMPAIGN_ENDED_EVENT, type ArtifactDraft, type TaskExecuteData } from '@/lib/orchestration/types';

// Inngest functions for the Master Agent's tasks. They run in the background worker
// (worker/index.ts, connected to Inngest), never inside Next.js requests.
//
//   queueDueAgentTasks  cron, every 15 min: queue every pending task due in the next 15 minutes
//                       (atomically), send one task/execute event per task, and check sandboxes
//   executeAgentTask    task/execute: sleep until the task's time, claim the run, take the campaign
//                       computer, run the agent (pausing for the user when it asks), let the Master
//                       Agent review it, save the result and artifacts, then send dependents
//   endCampaign         campaign/ended: save the sandbox's files to ImageKit, then kill it
//
// No task runs twice:
//   - queueing (pending → queued) is one Firestore transaction that hands out a fresh runId
//   - the event id is the runId, so Inngest drops duplicate events for the same run
//   - the executor is idempotent on runId, so a run starts at most once
//   - claiming (queued → running) only succeeds for the task's current runId
//   - results are saved only while the run is still the task's current one

/** Concurrent runs per user, and per agent type across all users. Sleeping and waiting runs don't count. */
const USER_CONCURRENCY = 3;
const AGENT_CONCURRENCY = 50;
/** Revisions the Master Agent may ask for after reviewing a deliverable. */
const MAX_REVISIONS = 1;
/** Times one run may pause for the user. */
const MAX_PAUSES = 5;
/** Waiting for a busy campaign computer: tries × interval, then the run is rescheduled. */
const LOCK_TRIES = 20;
const LOCK_RETRY = '30s';
const BUSY_RETRY_MS = 5 * 60_000;
/** Cron batches per run; anything beyond waits for the next run (overdue tasks are included). */
const MAX_CRON_BATCHES = 5;

export const queueDueAgentTasks = inngest.createFunction(
  { id: 'queue-due-agent-tasks', name: 'Queue due agent tasks', concurrency: { limit: 1 } },
  { cron: '*/15 * * * *' },
  async ({ step }) => {
    let queued = 0;
    for (let batch = 0; batch < MAX_CRON_BATCHES; batch++) {
      const due = await step.run(`queue-due-tasks-${batch}`, () => queueDueTasks());
      if (due.length) await step.sendEvent(`send-task-events-${batch}`, due.map(toExecuteEvent));
      queued += due.length;
      if (due.length < CRON_BATCH) break;
    }
    // Tasks whose event got lost (e.g. sending failed after queueing) are sent again with the
    // same runId; if the original event did arrive, Inngest drops the duplicate.
    const stuck = await step.run('find-stuck-tasks', () => findStuckTasks());
    if (stuck.length) await step.sendEvent('resend-stuck-tasks', stuck.map(toExecuteEvent));
    // Record sandboxes that paused themselves when idle, so the UI shows the real state.
    const sandboxes = await step.run('sync-sandboxes', () => listActiveSandboxCampaigns());
    return { queued, resent: stuck.length, sandboxesChecked: sandboxes };
  },
);

export const executeAgentTask = inngest.createFunction(
  {
    id: 'execute-agent-task',
    name: 'Execute agent task',
    retries: 3,
    idempotency: 'event.data.runId',
    concurrency: [
      { key: 'event.data.uid', limit: USER_CONCURRENCY },
      { key: 'event.data.agentType', limit: AGENT_CONCURRENCY },
    ],
    // Retries exhausted: fail the run (or, if it never started, hand it back to the cron).
    onFailure: async ({ event, error }) => {
      await abandonRunAndReport(event.data.event.data as TaskExecuteData, error.message);
    },
  },
  { event: TASK_EXECUTE_EVENT },
  async ({ event, step }) => {
    const data = event.data as TaskExecuteData;
    const { uid, taskId, runId, scheduledAt } = data;

    // Tasks are queued up to 15 minutes early; wait for the scheduled time (returns at once if past).
    await step.sleepUntil('wait-until-scheduled', new Date(scheduledAt));

    const claimed = await step.run('claim-run', () => claimRun(uid, taskId, runId));
    if (!claimed) return { skipped: 'This run is no longer queued (cancelled, superseded or already started).' };

    const info = await step.run('prepare-run', () => prepareRun(uid, taskId));
    if (!info) return { skipped: 'The task no longer exists.' };
    const campaignId = info.campaignId;
    const holder = agentHolder({ taskId, runId, agentType: info.agentType });

    /** Takes the campaign computer, waiting while someone else uses it. */
    const takeComputer = async (label: string): Promise<boolean> => {
      if (!info.usesSandbox || !campaignId) return true;
      for (let i = 0; i < LOCK_TRIES; i++) {
        if (await step.run(`${label}-lock-${i}`, () => acquireSandboxLock(campaignId, holder))) return true;
        await step.sleep(`${label}-wait-${i}`, LOCK_RETRY);
      }
      return false;
    };
    const releaseComputer = async (label: string) => {
      if (info.usesSandbox && campaignId) await step.run(`release-computer-${label}`, () => releaseSandboxLock(campaignId, holder));
    };

    if (!(await takeComputer('start'))) {
      await step.run('computer-busy', () => postponeRun(uid, taskId, runId, BUSY_RETRY_MS));
      return { status: 'rescheduled', reason: 'The campaign computer stayed busy.' };
    }

    let revision: Revision | null = null;
    let output = '';
    let artifacts: ArtifactDraft[] = [];
    for (let round = 0; round <= MAX_REVISIONS; round++) {
      let work: WorkResult = await step.run(`do-work-${round}`, () => doWork(uid, taskId, runId, revision));

      // The agent asked the user to do something (e.g. log in): the run sleeps until "Done".
      for (let pause = 0; work.kind === 'waiting_for_user'; pause++) {
        if (pause >= MAX_PAUSES) {
          await step.run('too-many-pauses', () => finishRun(uid, taskId, runId, { kind: 'failed', error: 'The agent kept asking for help.' }));
          return { status: 'failed' };
        }
        const done = await step.waitForEvent(`wait-for-user-${round}-${pause}`, {
          event: TASK_USER_DONE_EVENT,
          match: 'data.runId',
          timeout: `${Math.round(USER_ACTION_TTL_MS / 1000)}s`,
        });
        if (!done) {
          await step.run('expire-run', () => expireRun(uid, taskId, runId));
          return { status: 'expired' };
        }
        if (!(await takeComputer(`resume-${round}-${pause}`))) {
          await step.run(`resume-busy-${round}-${pause}`, () => finishRun(uid, taskId, runId, { kind: 'failed', error: 'The campaign computer stayed busy after your action.' }));
          return { status: 'failed' };
        }
        work = await step.run(`resume-work-${round}-${pause}`, () => resumeWork(uid, taskId, runId));
      }

      if (work.kind === 'stale') {
        await releaseComputer('stale');
        return { skipped: 'The run was cancelled while it was working.' };
      }
      if (work.kind === 'needs_input') {
        const question = work.question;
        await releaseComputer('question');
        await step.run('save-question', () => finishRun(uid, taskId, runId, { kind: 'needs_input', question }));
        return { status: 'needs_input' };
      }
      output = work.output;
      artifacts = work.artifacts;
      if (round === MAX_REVISIONS) break;
      const current = output;
      const review = await step.run(`review-${round}`, () => reviewWork(uid, taskId, current));
      if (review.approved) break;
      revision = { feedback: review.feedback, previousOutput: current };
    }
    await releaseComputer('done');

    const finalOutput = output;
    const finalArtifacts = artifacts;
    const finished = await step.run('save-result', () => finishRun(uid, taskId, runId, { kind: 'done', output: finalOutput, artifacts: finalArtifacts }));
    // Dependents (and a repeat due soon) were queued when the result was saved: send them now.
    if (finished.due.length) await step.sendEvent('send-due-tasks', finished.due.map(toExecuteEvent));
    const planId = finished.planId;
    if (planId) await step.run('update-plan', () => updatePlanProgress(uid, planId));
    return { status: finished.status, artifacts: finalArtifacts.length };
  },
);

export const endCampaign = inngest.createFunction(
  { id: 'end-campaign', name: 'End campaign: save files and stop its computer', retries: 3, concurrency: { key: 'event.data.campaignId', limit: 1 } },
  { event: CAMPAIGN_ENDED_EVENT },
  async ({ event, step }) => {
    const { uid, campaignId } = event.data as { uid: string; campaignId: string };
    const saved = await step.run('save-files-and-kill', () => saveCampaignFilesAndKill(uid, campaignId));
    return saved;
  },
);

/** Everything the background worker serves. */
export const agentFunctions = [queueDueAgentTasks, executeAgentTask, endCampaign];
