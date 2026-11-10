import 'server-only';
import type { AgentSettings } from '@/lib/agent-settings';
import { agentName } from '@/lib/ai/master-review';
import { inngest } from '@/lib/inngest/client';
import { dispatchDueTasks } from './scheduler';
import { PlanValidationError, dependentsOf, validatePlan, type TaskDraft } from './plan-graph';
import { addEvent, createPlan, getPlan, getTask, listPlanTasks, setTaskStatuses, toTimestamp, transitionPlan, updateTask } from './store';
import { ACTIVE_PLAN_STATUSES, MASTER_ID, TASK_USER_DONE_EVENT } from './types';

// The actions that change a plan: start, approve, cancel, answer an agent's question, rerun a task.
// Used by the Master Agent's tools and by the task board's buttons, so both follow the same rules.
// Each returns a short result the caller can show (or hand back to the model), never throws for
// expected problems.
//
// Starting work means setting tasks to pending with a scheduledAt; anything due within 15 minutes
// is sent to Inngest right away (dispatchDueTasks), the rest is picked up by the cron.

export type ActionResult = { ok: true; message: string; planId: string } | { ok: false; error: string };

const fail = (error: string): ActionResult => ({ ok: false, error });

export async function startPlan(
  uid: string,
  input: {
    campaignId: string | null;
    campaignName: string | null;
    userName: string | null;
    goal: string;
    settings: AgentSettings;
    timeZone: string;
    drafts: TaskDraft[];
  },
): Promise<ActionResult> {
  let tasks;
  try {
    tasks = validatePlan(input.drafts, { now: Date.now(), timeZone: input.timeZone });
  } catch (error) {
    if (error instanceof PlanValidationError) return fail(error.message);
    throw error;
  }

  // "Ask me first" means the user approves the plan before anything is scheduled.
  const status = input.settings.autonomy === 'ask' ? 'awaiting_approval' : 'running';
  const { plan, tasks: saved } = await createPlan(uid, { ...input, goal: input.goal.trim(), status, tasks });
  await addEvent(uid, {
    planId: plan.id,
    taskId: null,
    type: 'status',
    from: MASTER_ID,
    to: 'user',
    text: status === 'running' ? 'Plan scheduled' : 'Plan proposed, waiting for approval',
    status,
  });
  if (status === 'running') await dispatchDueTasks(uid, plan.id);

  const when = (ms: number) => new Date(ms).toLocaleString('en-US', { timeZone: input.timeZone, dateStyle: 'medium', timeStyle: 'short' });
  const list = saved.map((t) => `${t.id}: ${agentName(t.agentType)} — ${t.title} (runs ${when(t.scheduledAt)}${t.repeat ? ', repeats' : ''})`).join('; ');
  return {
    ok: true,
    planId: plan.id,
    message:
      status === 'running'
        ? `Plan ${plan.id} created and scheduled. Tasks: ${list}.`
        : `Plan ${plan.id} created and waiting for the user's approval. Tasks: ${list}.`,
  };
}

export async function approvePlan(uid: string, planId: string): Promise<ActionResult> {
  if (!(await transitionPlan(uid, planId, ['awaiting_approval'], 'running'))) return fail("This plan isn't waiting for approval.");
  const tasks = await listPlanTasks(uid, planId);
  // Times that passed while the plan waited for approval become "now".
  const now = Date.now();
  await Promise.all(
    tasks
      .filter((t) => t.status === 'draft')
      .map((t) => updateTask(uid, t.id, { status: 'pending', ...(t.scheduledAt < now ? { scheduledAt: toTimestamp(now) } : {}) })),
  );
  await addEvent(uid, { planId, taskId: null, type: 'status', from: 'user', to: MASTER_ID, text: 'Plan approved', status: 'running' });
  await dispatchDueTasks(uid, planId);
  return { ok: true, planId, message: 'Plan approved and scheduled.' };
}

export async function cancelPlan(uid: string, planId: string): Promise<ActionResult> {
  if (!(await transitionPlan(uid, planId, ACTIVE_PLAN_STATUSES, 'cancelled'))) return fail("This plan isn't active, so there's nothing to cancel.");
  const tasks = await listPlanTasks(uid, planId);
  // Finished work is kept. Queued runs are skipped when their event arrives, a running agent's
  // result is discarded when it finishes, and repeating tasks stop.
  const open = tasks.filter((t) => ['draft', 'pending', 'queued', 'running', 'needs_input', 'waiting_for_user'].includes(t.status));
  await setTaskStatuses(uid, open.map((t) => t.id), 'cancelled');
  // Runs paused for the user are woken up, so they see the cancellation and let go of the computer.
  const paused = open.filter((t) => t.status === 'waiting_for_user' && t.runId);
  if (paused.length) {
    await inngest
      .send(paused.map((t) => ({ name: TASK_USER_DONE_EVENT, data: { uid, taskId: t.id, runId: t.runId } })))
      .catch((error) => console.error('Waking paused runs after cancelling failed:', error));
  }
  await addEvent(uid, { planId, taskId: null, type: 'status', from: 'user', to: MASTER_ID, text: 'Plan cancelled', status: 'cancelled' });
  return { ok: true, planId, message: 'Plan cancelled.' };
}

/** Passes the user's answer to a specialist that is waiting, and runs its task again now. */
export async function answerQuestion(uid: string, taskId: string, answer: string): Promise<ActionResult> {
  const task = await getTask(uid, taskId);
  if (!task) return fail('No task with that id.');
  if (task.status !== 'needs_input') return fail("That task isn't waiting for an answer.");
  const text = answer.trim();
  if (!text) return fail('The answer is empty.');

  // Answer the most recent open question.
  const clarifications = [...task.clarifications];
  const open = clarifications.map((c) => c.answer).lastIndexOf(null);
  if (open >= 0) clarifications[open] = { ...clarifications[open], answer: text };
  else clarifications.push({ question: '(follow-up from the user)', answer: text, askedAt: Date.now() });

  await updateTask(uid, taskId, { status: 'pending', clarifications, scheduledAt: toTimestamp(Date.now()) });
  await addEvent(uid, { planId: task.planId, taskId, type: 'answer', from: 'user', to: task.agentType, text, status: 'pending' });

  const stillWaiting = (await listPlanTasks(uid, task.planId)).some((t) => t.status === 'needs_input');
  if (!stillWaiting) await transitionPlan(uid, task.planId, ['needs_input'], 'running');
  await dispatchDueTasks(uid, task.planId);
  return {
    ok: true,
    planId: task.planId,
    message: stillWaiting
      ? `Answer passed to the ${agentName(task.agentType)}. Another agent is still waiting for an answer.`
      : `Answer passed to the ${agentName(task.agentType)}; it's back at work.`,
  };
}

/** Runs a finished, failed or expired task again now (with optional feedback), then finished tasks that built on it. */
export async function rerunTask(uid: string, taskId: string, feedback: string | null): Promise<ActionResult> {
  const task = await getTask(uid, taskId);
  if (!task) return fail('No task with that id.');
  if (task.status !== 'done' && task.status !== 'failed' && task.status !== 'expired') return fail('Only finished, failed or expired tasks can be rerun.');
  const plan = await getPlan(uid, task.planId);
  if (!plan || plan.status === 'cancelled' || plan.status === 'awaiting_approval') return fail("This task's plan isn't active.");

  const tasks = await listPlanTasks(uid, task.planId);
  const dependents = [...dependentsOf(taskId, tasks)].filter((id) => tasks.find((t) => t.id === id)?.status === 'done');
  const now = toTimestamp(Date.now());

  // `rerunning` makes the dependents wait for this run instead of building on the old result.
  await updateTask(uid, taskId, { status: 'pending', feedback: feedback?.trim() || null, error: null, scheduledAt: now, rerunning: true });
  await setTaskStatuses(uid, dependents, 'pending', { scheduledAt: now, rerunning: true });
  await addEvent(uid, {
    planId: task.planId,
    taskId,
    type: 'assigned',
    from: MASTER_ID,
    to: task.agentType,
    text: feedback?.trim() ? `Rerun with feedback: ${feedback.trim()}` : 'Rerun',
    status: 'pending',
  });

  await transitionPlan(uid, task.planId, ['completed', 'failed'], 'running', { error: null });
  await dispatchDueTasks(uid, task.planId);
  const extra = dependents.length ? ` ${dependents.length} task(s) that built on it will run again after it.` : '';
  return { ok: true, planId: task.planId, message: `The ${agentName(task.agentType)} will redo "${task.title}" now.${extra}` };
}
