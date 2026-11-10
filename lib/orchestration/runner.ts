import 'server-only';
import { saveChatMessage } from '@/lib/agent-chats';
import { agentName, reviewDeliverable, summarizePlan } from '@/lib/ai/master-review';
import type { AgentRunOutcome, AgentTaskContext } from '@/lib/agents/context';
import { definitionOf } from '@/lib/agents/registry';
import { resumeAgentTask, runAgentTask } from '@/lib/agents/run';
import { LOCK_TTL_MS, releaseSandboxLock, renewSandboxLock, type LockHolder } from '@/lib/sandbox/lock';
import { pauseSandbox } from '@/lib/sandbox/manager';
import { queueDuePlanTasks } from './scheduler';
import {
  abandonRun,
  addEvent,
  claimPlanSummary,
  completeRun,
  deleteRunState,
  getArtifacts,
  getPlan,
  getPlanContext,
  getTask,
  isRunActive,
  listPlanTasks,
  loadRunState,
  markWaitingForUser,
  releaseRun,
  resumeFromWaiting,
  saveArtifacts,
  savePlanSummary,
  saveRunState,
  transitionPlan,
  type RunOutcome,
} from './store';
import { MASTER_ID, hasRun, type ArtifactDraft, type SpecialistId, type Task, type TaskExecuteData, type TaskStatus, type WaitingFor } from './types';

// The work of one task run, split into the steps the Inngest executor calls in the background
// worker (lib/inngest/agent-tasks.ts). Each step is safe to retry: it re-reads what it needs, and
// steps that change state only do so while the run is still the task's current one.
//
//   prepareRun          who runs it and whether it needs the campaign computer (sandbox)
//   doWork / resumeWork the specialist works; may pause for the user (waiting_for_user)
//   reviewWork          the Master Agent reviews the result (may ask for one revision)
//   finishRun           saves the result and artifacts; reschedules repeats; returns due dependents
//   expireRun           the user never came back: the run expires
//   updatePlanProgress  the Master Agent's report once every task has run; completes the plan

/** How long a paused run waits for the user ("Login now" … "Done") before it expires. */
export const USER_ACTION_TTL_MS = (Number(process.env.USER_ACTION_TTL_HOURS) || 24) * 3_600_000;

export type Revision = { feedback: string; previousOutput: string };
export type WorkResult =
  | { kind: 'done'; output: string; summary: string; artifacts: ArtifactDraft[] }
  | { kind: 'needs_input'; question: string }
  | { kind: 'waiting_for_user'; reason: string }
  | { kind: 'stale' };

export type RunInfo = { agentType: SpecialistId; campaignId: string | null; usesSandbox: boolean };

const statusEvent = (uid: string, task: Task, status: TaskStatus, text: string) =>
  addEvent(uid, { planId: task.planId, taskId: task.id, type: 'status', from: 'system', to: null, text, status });

/** The lock holder for an agent's run. */
export const agentHolder = (data: Pick<TaskExecuteData, 'taskId' | 'runId' | 'agentType'>): LockHolder => ({
  kind: 'agent',
  taskId: data.taskId,
  runId: data.runId,
  agentType: data.agentType,
});

export async function prepareRun(uid: string, taskId: string): Promise<RunInfo | null> {
  const task = await getTask(uid, taskId);
  if (!task) return null;
  const usesSandbox = definitionOf(task.agentType).usesSandbox && Boolean(task.campaignId);
  return { agentType: task.agentType, campaignId: task.campaignId, usesSandbox };
}

/** The sandbox stayed busy: give the run back to the schedule a few minutes from now. */
export async function postponeRun(uid: string, taskId: string, runId: string, delayMs: number): Promise<void> {
  const task = await getTask(uid, taskId);
  if (task && (await releaseRun(uid, taskId, runId, Date.now() + delayMs))) {
    await statusEvent(uid, task, 'pending', 'The computer was busy; rescheduled');
  }
}

/** Builds the context a specialist works with, including files handed over from its dependencies. */
async function buildContext(uid: string, task: Task, runId: string): Promise<AgentTaskContext> {
  const [ctx, tasks] = await Promise.all([getPlanContext(uid, task.planId), listPlanTasks(uid, task.planId)]);
  const finished = tasks.filter((t) => t.id !== task.id && hasRun(t));
  const dependencies = finished.filter((t) => task.dependsOn.includes(t.id));
  const handoff = await getArtifacts(uid, dependencies.flatMap((d) => d.artifactIds));
  return {
    uid,
    campaignId: task.campaignId,
    planId: task.planId,
    taskId: task.id,
    runId,
    agentType: task.agentType,
    settings: ctx.settings,
    campaignName: ctx.campaignName,
    userName: ctx.userName,
    goal: ctx.goal,
    task,
    finished,
    handoff,
    usesSandbox: definitionOf(task.agentType).usesSandbox && Boolean(task.campaignId),
    questions: 0,
    updates: 0,
    escalation: null,
    generated: [],
    result: null,
  };
}

/**
 * While an agent works, keep its sandbox lock alive even through long model calls. Returns a stop
 * function.
 */
function keepLock(task: Task, runId: string, usesSandbox: boolean): () => void {
  if (!usesSandbox || !task.campaignId) return () => {};
  const campaignId = task.campaignId;
  const holder = agentHolder({ taskId: task.id, runId, agentType: task.agentType });
  const timer = setInterval(() => void renewSandboxLock(campaignId, holder).catch(() => {}), LOCK_TTL_MS / 3);
  return () => clearInterval(timer);
}

/**
 * Turns the agent's outcome into a work result. A pause for the user is handled here: the RunState
 * is saved, the task waits, the sandbox lock is released and the sandbox paused, and the user is
 * told in the Master Agent chat.
 */
async function settle(uid: string, task: Task, runId: string, outcome: AgentRunOutcome): Promise<WorkResult> {
  if (outcome.kind !== 'waiting_for_user') {
    if (outcome.kind === 'done') {
      await addEvent(uid, { planId: task.planId, taskId: task.id, type: 'response', from: task.agentType, to: MASTER_ID, text: outcome.output, status: null });
    }
    return outcome;
  }

  await saveRunState(uid, task.id, runId, outcome.runState);
  const now = Date.now();
  const waitingFor: WaitingFor = { ...outcome.waitingFor, since: now, expiresAt: now + USER_ACTION_TTL_MS };
  if (!(await markWaitingForUser(uid, task.id, runId, waitingFor))) return { kind: 'stale' };
  if (task.campaignId) {
    await releaseSandboxLock(task.campaignId, agentHolder({ taskId: task.id, runId, agentType: task.agentType }));
    await pauseSandbox(task.campaignId);
  }
  await statusEvent(uid, task, 'waiting_for_user', `${agentName(task.agentType)} needs you: ${waitingFor.reason}`);
  await saveChatMessage(uid, MASTER_ID, {
    from: 'agent',
    kind: 'clarification',
    planId: task.planId,
    text: `The **${agentName(task.agentType)}** needs you on the campaign computer for "${task.title}":\n\n${waitingFor.reason}\n\nOpen the task and press **Login now**. You do it yourself; the agent never sees your password. Press **Done** when you're finished and it will carry on.`,
  });
  return { kind: 'waiting_for_user', reason: waitingFor.reason };
}

/** Runs the task with its specialist. Throws on model or network errors, so Inngest retries the step. */
export async function doWork(uid: string, taskId: string, runId: string, revision: Revision | null): Promise<WorkResult> {
  if (!(await isRunActive(uid, taskId, runId))) return { kind: 'stale' };
  const task = await getTask(uid, taskId);
  if (!task) return { kind: 'stale' };
  if (!revision) await statusEvent(uid, task, 'running', `${agentName(task.agentType)} started work`);

  const ctx = await buildContext(uid, revision ? { ...task, feedback: revision.feedback, output: revision.previousOutput } : task, runId);
  const stop = keepLock(task, runId, ctx.usesSandbox);
  try {
    return await settle(uid, task, runId, await runAgentTask(ctx));
  } finally {
    stop();
  }
}

/** Continues a run the user unblocked ("Done"): loads its RunState and runs on. */
export async function resumeWork(uid: string, taskId: string, runId: string): Promise<WorkResult> {
  const task = await getTask(uid, taskId);
  if (!task) return { kind: 'stale' };
  // On a retry of this step the task is already running again; carry on either way.
  if (task.status === 'waiting_for_user' && !(await resumeFromWaiting(uid, taskId, runId))) return { kind: 'stale' };
  if (!(await isRunActive(uid, taskId, runId))) return { kind: 'stale' };
  const state = await loadRunState(uid, runId);
  if (!state) throw new Error(`No saved run state for ${runId}.`);
  await statusEvent(uid, task, 'running', `${agentName(task.agentType)} is back at work`);

  const stop = keepLock(task, runId, definitionOf(task.agentType).usesSandbox);
  try {
    return await settle(uid, task, runId, await resumeAgentTask(task.agentType, state));
  } finally {
    stop();
  }
}

/** The Master Agent reviews a deliverable. If the review itself fails, the work is accepted. */
export async function reviewWork(uid: string, taskId: string, output: string): Promise<{ approved: boolean; feedback: string }> {
  const task = await getTask(uid, taskId);
  if (!task) return { approved: true, feedback: '' };
  const ctx = await getPlanContext(uid, task.planId);

  let review = { approved: true, feedback: '' };
  try {
    review = await reviewDeliverable({ settings: ctx.settings, goal: ctx.goal, task, output });
  } catch (error) {
    console.error(`Review of task ${taskId} failed; accepting the work:`, error);
  }
  await addEvent(uid, {
    planId: task.planId,
    taskId,
    type: 'review',
    from: MASTER_ID,
    to: task.agentType,
    text: review.approved ? review.feedback || 'Approved' : review.feedback,
    status: null,
  });
  return review;
}

export type FinishInput =
  | { kind: 'done'; output: string; artifacts: ArtifactDraft[] }
  | { kind: 'needs_input'; question: string }
  | { kind: 'failed'; error: string };

/**
 * Saves how a run ended (artifacts first, linked to the campaign and task) and tells the user when
 * they need to act. Returns the plan's tasks that are now due (dependents of this task, or its own
 * next repeat if it's soon), already queued, for the executor to send.
 */
export async function finishRun(
  uid: string,
  taskId: string,
  runId: string,
  input: FinishInput,
): Promise<{ planId: string | null; status: TaskStatus | null; due: TaskExecuteData[] }> {
  const task = await getTask(uid, taskId);
  if (!task) return { planId: null, status: null, due: [] };

  let outcome: RunOutcome;
  if (input.kind === 'done') {
    const artifactIds = await saveArtifacts(
      uid,
      { campaignId: task.campaignId, planId: task.planId, taskId, runId, agentType: task.agentType },
      input.artifacts,
    );
    outcome = { kind: 'done', output: input.output, artifactIds };
  } else {
    outcome = input;
  }

  const status = await completeRun(uid, taskId, runId, outcome);
  await deleteRunState(uid, runId).catch(() => {});
  if (!status) return { planId: task.planId, status: null, due: [] }; // cancelled or superseded

  if (status === 'needs_input' && input.kind === 'needs_input') {
    await transitionPlan(uid, task.planId, ['running'], 'needs_input');
    await statusEvent(uid, task, 'needs_input', `${agentName(task.agentType)} is waiting for your answer`);
    await saveChatMessage(uid, MASTER_ID, {
      from: 'agent',
      kind: 'clarification',
      planId: task.planId,
      text: `The **${agentName(task.agentType)}** needs your input for "${task.title}":\n\n${input.question}\n\nReply here and I'll pass your answer on.`,
    });
    return { planId: task.planId, status, due: [] };
  }

  if (status === 'failed') {
    await reportFailure(uid, task, `${agentName(task.agentType)} could not complete "${task.title}".`);
    return { planId: task.planId, status, due: [] };
  }

  const count = input.kind === 'done' && input.artifacts.length ? ` with ${input.artifacts.length} artifact${input.artifacts.length === 1 ? '' : 's'}` : '';
  await statusEvent(
    uid,
    task,
    status,
    status === 'pending' ? `${agentName(task.agentType)} finished this run${count}; the next one is scheduled` : `${agentName(task.agentType)} finished${count}`,
  );
  return { planId: task.planId, status, due: await queueDuePlanTasks(uid, task.planId) };
}

/** The user didn't come back in time: the run expires (they can retry it). */
export async function expireRun(uid: string, taskId: string, runId: string): Promise<void> {
  const task = await getTask(uid, taskId);
  if (!task) return;
  const hours = Math.round(USER_ACTION_TTL_MS / 3_600_000);
  const status = await completeRun(uid, taskId, runId, { kind: 'expired', error: `Nobody finished the requested action within ${hours} hours.` });
  await deleteRunState(uid, runId).catch(() => {});
  if (status !== 'expired') return;
  await reportFailure(uid, task, `${agentName(task.agentType)} waited ${hours} hours for you on "${task.title}" and stopped.`, 'expired');
}

/** Called when Inngest gives up on a run after its retries. */
export async function abandonRunAndReport(data: TaskExecuteData, error: string): Promise<void> {
  const result = await abandonRun(data.uid, data.taskId, data.runId, 'The agent could not complete this task.');
  console.error(`Run ${data.runId} gave up (${result ?? 'no change'}):`, error);
  const task = await getTask(data.uid, data.taskId);
  if (task?.campaignId) await releaseSandboxLock(task.campaignId, agentHolder(data)).catch(() => {});
  await deleteRunState(data.uid, data.runId).catch(() => {});
  if (result === 'failed' && task) await reportFailure(data.uid, task, `${agentName(task.agentType)} could not complete "${task.title}".`);
}

/** Marks the plan failed and tells the user in the Master Agent chat. Tasks that depend on it wait. */
async function reportFailure(uid: string, task: Task, error: string, status: 'failed' | 'expired' = 'failed') {
  await statusEvent(uid, task, status, error);
  if (!(await transitionPlan(uid, task.planId, ['running', 'needs_input'], 'failed', { error }))) return;
  await saveChatMessage(uid, MASTER_ID, {
    from: 'agent',
    kind: 'problem',
    planId: task.planId,
    text: `I hit a problem: ${error} Press **Retry** on the task, or ask me to retry it.`,
  });
}

/**
 * Once every task has run at least once, the Master Agent posts its report (exactly once). The plan
 * completes when nothing is left to run; repeating tasks keep it running until their series end.
 */
export async function updatePlanProgress(uid: string, planId: string): Promise<void> {
  const [plan, tasks] = await Promise.all([getPlan(uid, planId), listPlanTasks(uid, planId)]);
  if (!plan || plan.status !== 'running') return;
  const live = tasks.filter((t) => t.status !== 'cancelled');

  if (!plan.summary && live.every(hasRun) && (await claimPlanSummary(uid, planId))) {
    const { settings } = await getPlanContext(uid, planId);
    let summary: string;
    try {
      summary = await summarizePlan({ settings, goal: plan.goal, tasks: live });
    } catch (error) {
      // Still deliver the work if the summary fails.
      console.error(`Summary for plan ${planId} failed:`, error);
      summary = `The team finished "${plan.goal}". Here is the work:\n\n${live.map((t) => `**${agentName(t.agentType)} · ${t.title}**\n${t.output}`).join('\n\n')}`;
    }
    const artifactCount = live.reduce((n, t) => n + t.artifactIds.length, 0);
    if (artifactCount) summary += `\n\n_${artifactCount} file${artifactCount === 1 ? '' : 's'} and image${artifactCount === 1 ? '' : 's'} are under Tasks._`;
    const repeating = live.filter((t) => t.status === 'pending' && t.repeat);
    if (repeating.length) {
      summary += `\n\n_${repeating.length === 1 ? 'One task repeats' : `${repeating.length} tasks repeat`} on schedule; you'll find each run under Tasks._`;
    }
    await savePlanSummary(uid, planId, summary);
    await saveChatMessage(uid, MASTER_ID, { from: 'agent', kind: 'summary', planId, text: summary });
  }

  if (live.length > 0 && live.every((t) => t.status === 'done')) {
    if (await transitionPlan(uid, planId, ['running'], 'completed')) {
      await addEvent(uid, { planId, taskId: null, type: 'status', from: 'system', to: null, text: 'Plan completed', status: 'completed' });
    }
  }
}
