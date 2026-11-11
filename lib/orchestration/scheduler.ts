import 'server-only';
import { inngest } from '@/lib/inngest/client';
import { getAdminDb } from '@/lib/firebase-admin';
import { findDueTaskRefs, findStuckQueued, pendingTaskRefs, queueTaskRefs } from './store';
import { TASK_EXECUTE_EVENT, type TaskExecuteData } from './types';

// Turns due tasks into Inngest `task/execute` events. Tasks are queued in Firestore first (in one
// transaction, which hands out the runId), then their events are sent with `id: runId`, so Inngest
// drops any duplicate of the same run.
//
//   The cron (every 15 min) queues every user's tasks due in the next 15 minutes.
//   dispatchDueTasks sends a plan's due tasks right away, for work that can't wait for the cron:
//   a new plan, an approval, an answer to an agent's question, a rerun, a finished dependency.

/** How far ahead tasks are queued. Matches the cron interval, so nothing falls between runs. */
export const QUEUE_HORIZON_MS = 15 * 60_000;
/** Queued tasks this far past their time without starting get their event sent again. */
const STUCK_AFTER_MS = 30 * 60_000;
/** Tasks queued per cron batch (a Firestore transaction allows 500 writes). */
export const CRON_BATCH = 200;

export const toExecuteEvent = (data: TaskExecuteData) => ({ name: TASK_EXECUTE_EVENT, id: data.runId, data });

/**
 * The event again for a run whose first event never started it (no worker was running, or sending
 * failed). Inngest ignores a repeated event id for 24 hours, so it gets a fresh id; the run still
 * can't start twice, because the executor is idempotent on runId and claiming needs a queued task.
 */
export const toResendEvent = (data: TaskExecuteData) => ({ name: TASK_EXECUTE_EVENT, id: `${data.runId}-resend-${Date.now()}`, data });

/** Queues every user's pending tasks due within the horizon (one transaction per batch). */
export async function queueDueTasks(limit = CRON_BATCH): Promise<TaskExecuteData[]> {
  const horizon = Date.now() + QUEUE_HORIZON_MS;
  return queueTaskRefs(await findDueTaskRefs(horizon, limit), horizon);
}

/** Queued tasks whose event seems lost, with their existing runId. */
export async function findStuckTasks(limit = 100): Promise<TaskExecuteData[]> {
  return findStuckQueued(Date.now() - STUCK_AFTER_MS, limit);
}

/** Queues one plan's pending tasks that are due within the horizon and whose dependencies have run. */
export async function queueDuePlanTasks(uid: string, planId: string): Promise<TaskExecuteData[]> {
  return queueTaskRefs(await pendingTaskRefs(uid, planId), Date.now() + QUEUE_HORIZON_MS);
}

/**
 * Sends task/execute events from a request. If sending fails, the tasks stay queued and the cron
 * re-sends them (same runId), so a failure here never loses or duplicates a run.
 */
export async function sendTaskEvents(events: TaskExecuteData[]): Promise<void> {
  if (events.length === 0) return;
  try {
    await inngest.send(events.map(toExecuteEvent));
  } catch (error) {
    console.error(`Sending ${events.length} task/execute event(s) failed; the cron will retry:`, error);
  }
}

/**
 * Sends the events of every queued task again (same runId, so a run that did get its event isn't
 * started twice). Used when the worker starts: if events were sent while nothing was running, the
 * tasks are picked up now instead of waiting for the cron. Per-user queries, so no index is needed.
 */
export async function resendQueuedTasks({ olderThanMs = 0 }: { olderThanMs?: number } = {}): Promise<number> {
  const db = getAdminDb();
  const users = await db.collection('users').listDocuments();
  const events: TaskExecuteData[] = [];
  const cutoff = Date.now() - olderThanMs;
  for (const user of users) {
    const snap = await user.collection('tasks').where('status', '==', 'queued').get();
    for (const d of snap.docs) {
      if (!d.get('runId')) continue;
      // Only tasks that are due and have been waiting a while (not ones sleeping until their time).
      const queuedAt = d.get('queuedAt')?.toMillis?.() ?? 0;
      const scheduledAt = d.get('scheduledAt')?.toMillis?.() ?? 0;
      if (olderThanMs && (queuedAt > cutoff || scheduledAt > cutoff)) continue;
      events.push({
        uid: user.id,
        taskId: d.id,
        runId: d.get('runId'),
        agentType: d.get('agentType') ?? d.get('agentId'),
        scheduledAt: d.get('scheduledAt')?.toMillis?.() ?? Date.now(),
      });
    }
  }
  if (events.length) await inngest.send(events.map(toResendEvent));
  return events.length;
}

/** Queues a plan's due tasks and sends their events right away. */
export async function dispatchDueTasks(uid: string, planId: string): Promise<number> {
  const events = await queueDuePlanTasks(uid, planId);
  await sendTaskEvents(events);
  return events.length;
}
