import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { inngest } from '@/lib/inngest/client';
import { getTask } from '@/lib/orchestration/store';
import { rerunTask } from '@/lib/orchestration/service';
import { TASK_USER_DONE_EVENT } from '@/lib/orchestration/types';
import { getStreamUrl } from '@/lib/sandbox/manager';
import { tabFor } from '@/lib/sandbox/browser';
import { browserCommand, computerFeatures, getComputer } from '@/lib/sandbox/computer';
import { acquireSandboxLock, releaseSandboxLock, type LockHolder } from '@/lib/sandbox/lock';

// POST /api/agents/tasks/:taskId { action } — the user's side of a task.
//   login  the task is waiting for the user: wake the campaign computer, hand it to the user and
//          return an interactive live stream URL. The user logs in themselves; the agent never
//          sees credentials.
//   done   the user finished: hand the computer back and resume the agent's paused run.
//   retry  run a failed or expired task again.

export const runtime = 'nodejs';
export const maxDuration = 60;

const bodySchema = z.object({ action: z.enum(['login', 'done', 'retry']) });
/** How long the user may hold the computer before an agent can take it back. */
const USER_LOCK_MS = 30 * 60_000;

const userHolder = (taskId: string): LockHolder => ({ kind: 'user', taskId, runId: null, agentType: null });

export async function POST(request: Request, ctx: RouteContext<'/api/agents/tasks/[taskId]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { taskId } = await ctx.params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !/^[A-Za-z0-9]{1,64}$/.test(taskId)) return Response.json({ error: 'Invalid request.' }, { status: 400 });

  const task = await getTask(user.uid, taskId);
  if (!task) return Response.json({ error: 'Task not found.' }, { status: 404 });
  const { action } = parsed.data;

  try {
    if (action === 'retry') {
      const result = await rerunTask(user.uid, taskId, null);
      return result.ok ? Response.json({ ok: true, message: result.message }) : Response.json({ error: result.error }, { status: 409 });
    }

    if (task.status !== 'waiting_for_user' || !task.runId || !task.campaignId) {
      return Response.json({ error: "This task isn't waiting for you." }, { status: 409 });
    }

    if (action === 'login') {
      const { view } = computerFeatures();
      if (!(await acquireSandboxLock(task.campaignId, userHolder(taskId), USER_LOCK_MS))) {
        return Response.json({ error: 'The campaign computer is in use by another agent. Try again in a minute.' }, { status: 409 });
      }
      const url = view === 'stream' ? await getStreamUrl(task.campaignId, { viewOnly: false }) : null;
      // Show the agent's own tab (where it left the login page): in the stream, or as the front tab
      // of the Chrome window on this machine.
      await getComputer(task.campaignId)
        .then((computer) => browserCommand(computer, { action: 'focus', tab: tabFor(task.agentType, task.id) }))
        .catch((error) => console.warn(`Couldn't bring the agent's tab to the front for task ${taskId}:`, error));
      return Response.json(
        { ok: true, url, view, tab: tabFor(task.agentType, task.id), campaignId: task.campaignId, reason: task.waitingFor?.reason ?? null, pageUrl: task.waitingFor?.url ?? null },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // done
    await releaseSandboxLock(task.campaignId, userHolder(taskId));
    await inngest.send({ name: TASK_USER_DONE_EVENT, data: { uid: user.uid, taskId, runId: task.runId } });
    return Response.json({ ok: true, message: 'Thanks! The agent is picking up where it left off.' });
  } catch (error) {
    console.error(`Task action "${action}" on ${taskId} failed:`, error);
    return Response.json({ error: 'Something went wrong. Please try again.' }, { status: 502 });
  }
}
