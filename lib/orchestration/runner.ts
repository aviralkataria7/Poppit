import 'server-only';
import { notify } from '@/lib/notifications';
import { getCampaignBrand } from '@/lib/brand-store';
import { saveChatMessage } from '@/lib/agent-chats';
import { agentName, reviewDeliverable, summarizePlan } from '@/lib/ai/master-review';
import { withUserAI } from '@/lib/integrations/ai-keys';
import type { AgentRunOutcome, AgentTaskContext } from '@/lib/agents/context';
import { definitionOf } from '@/lib/agents/registry';
import { resumeAgentTask, runAgentTask } from '@/lib/agents/run';
import { releaseSandboxLock, type LockHolder } from '@/lib/sandbox/lock';
import { pauseComputer } from '@/lib/sandbox/computer';
import { queueDuePlanTasks } from './scheduler';
import {
  abandonRun,
  addEvent,
  claimPlanSummary,
  completeRun,
  deleteRunState,
  discardOtherDrafts,
  getArtifacts,
  getDrafts,
  listRunDraftIds,
  saveDraft,
  getPlan,
  getPlanContext,
  getTask,
  isRunActive,
  listPlanTasks,
  loadRunState,
  markWaitingForUser,
  otherTaskRunning,
  resumeFromWaiting,
  saveArtifacts,
  savePlanSummary,
  saveRunState,
  transitionPlan,
  type RunOutcome,
} from './store';
import { MASTER_ID, hasRun, type DraftType, type SocialPlatform, type Source, type SpecialistId, type Task, type TaskExecuteData, type TaskStatus, type WaitingFor } from './types';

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
type DoneResult = Extract<AgentRunOutcome, { kind: 'done' }>;

export type WorkResult =
  | DoneResult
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

/** Builds the context a specialist works with, including files handed over from its dependencies. */
/** A revision the Master Agent asked for gets a shorter budget than a first run. */
const REVISION_BUDGET_MS = 2 * 60_000;

async function buildContext(uid: string, task: Task, runId: string, revision: boolean): Promise<AgentTaskContext> {
  const [ctx, tasks, brand] = await Promise.all([getPlanContext(uid, task.planId), listPlanTasks(uid, task.planId), getCampaignBrand(task.campaignId)]);
  const finished = tasks.filter((t) => t.id !== task.id && hasRun(t));
  const dependencies = finished.filter((t) => task.dependsOn.includes(t.id));
  const [handoff, handoffDrafts] = await Promise.all([
    getArtifacts(uid, dependencies.flatMap((d) => d.artifactIds)),
    getDrafts(uid, dependencies.flatMap((d) => d.draftIds)),
  ]);
  const budget = definitionOf(task.agentType).timeBudgetMs;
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
    timeZone: ctx.timeZone,
    brand,
    task,
    finished,
    handoff,
    handoffDrafts: handoffDrafts.filter((d) => d.status === 'draft'),
    usesSandbox: definitionOf(task.agentType).usesSandbox && Boolean(task.campaignId),
    deadlineAt: Date.now() + (revision ? Math.min(budget, definitionOf(task.agentType).revisionBudgetMs ?? REVISION_BUDGET_MS) : budget),
    pausedAt: null,
    sources: [],
    draftIds: [],
    researchIds: [],
    draftKeys: {},
    browsing: task.browsing,
    steps: 0,
    // Notes already in the prompt don't need to be repeated.
    notesSeen: task.notes.length,
    notesCheckedAt: Date.now(),
    questions: 0,
    updates: 0,
    escalation: null,
    generated: [],
    result: null,
  };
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
  // Pause the computer while it waits for the user, unless other agents are still using it.
  if (task.campaignId && !(await otherTaskRunning(uid, task.campaignId, task.id))) await pauseComputer(task.campaignId);
  await statusEvent(uid, task, 'waiting_for_user', `${agentName(task.agentType)} needs you: ${waitingFor.reason}`);
  await notify(uid, { kind: 'needs_you', title: `${agentName(task.agentType)} needs you`, body: waitingFor.reason, href: `/dashboard/agent?agent=${task.agentType}`, campaignId: task.campaignId });
  await saveChatMessage(uid, task.campaignId, MASTER_ID, {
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

  const ctx = await buildContext(uid, revision ? { ...task, feedback: revision.feedback, output: revision.previousOutput } : task, runId, !!revision);
  return settle(uid, task, runId, await runAgentTask(ctx));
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

  return settle(uid, task, runId, await resumeAgentTask(task.agentType, state));
}

/** The Master Agent reviews a deliverable. If the review itself fails, the work is accepted. */
export async function reviewWork(uid: string, taskId: string, output: string): Promise<{ approved: boolean; feedback: string }> {
  const task = await getTask(uid, taskId);
  if (!task) return { approved: true, feedback: '' };
  const ctx = await getPlanContext(uid, task.planId);

  let review = { approved: true, feedback: '' };
  try {
    review = await withUserAI(uid, () => reviewDeliverable({ settings: ctx.settings, goal: ctx.goal, task, output }));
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
  | DoneResult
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
    // A revision that saved new drafts replaces the first attempt's; one that saved none keeps them.
    let draftIds = input.draftIds;
    if (draftIds.length) await discardOtherDrafts(uid, runId, draftIds).catch((error) => console.warn('Discarding replaced drafts failed:', error));
    else draftIds = await listRunDraftIds(uid, runId).catch(() => []);
    // Creator content is always kept as a draft, even if the agent didn't save one itself.
    if (task.agentType === 'creator' && draftIds.length === 0 && input.output.trim()) {
      const id = await saveDraft(uid, { campaignId: task.campaignId, planId: task.planId, taskId, runId }, draftFromOutput(task, input.output, input.artifacts)).catch(
        (error) => (console.warn('Saving the Creator output as a draft failed:', error), null),
      );
      if (id) draftIds = [id];
    }
    outcome = {
      kind: 'done',
      output: input.output,
      summary: input.summary,
      data: input.data,
      sources: dedupeSources(input.sources),
      artifactIds,
      draftIds,
      researchIds: input.researchIds,
    };
  } else {
    outcome = input;
  }

  const status = await completeRun(uid, taskId, runId, outcome);
  await deleteRunState(uid, runId).catch(() => {});
  if (!status) return { planId: task.planId, status: null, due: [] }; // cancelled or superseded

  if (status === 'needs_input' && input.kind === 'needs_input') {
    await transitionPlan(uid, task.planId, ['running'], 'needs_input');
    await statusEvent(uid, task, 'needs_input', `${agentName(task.agentType)} is waiting for your answer`);
    await notify(uid, { kind: 'question', title: `${agentName(task.agentType)} has a question`, body: input.question, href: '/dashboard/agent', campaignId: task.campaignId });
    await saveChatMessage(uid, task.campaignId, MASTER_ID, {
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

const PLATFORM_WORDS: [SocialPlatform, RegExp][] = [
  ['instagram', /instagram|\binsta\b|\breels?\b/i],
  ['youtube', /youtube|\bshorts\b/i],
  ['linkedin', /linkedin/i],
  ['x', /\btwitter\b|\btweet|\bx post|\bon x\b/i],
  ['facebook', /facebook/i],
  ['pinterest', /pinterest|\bpin\b/i],
  ['threads', /\bthreads\b/i],
];
const TYPE_WORDS: [DraftType, RegExp][] = [
  ['reel_script', /\breel|\bscript|\bshorts?\b|\bvideo/i],
  ['thread', /\bthread/i],
  ['carousel', /carousel/i],
  ['story', /\bstor(y|ies)\b/i],
  ['caption', /caption/i],
  ['idea', /\bideas?\b/i],
];

/** A draft built from a Creator task's output (platform and format guessed from the task). */
function draftFromOutput(task: Task, output: string, artifacts: { type: string; url: string | null }[]) {
  const about = `${task.title} ${task.instructions}`;
  const hashtags = [...new Set(output.match(/#[\p{L}\p{N}_]+/gu) ?? [])].slice(0, 30);
  return {
    platform: PLATFORM_WORDS.find(([, re]) => re.test(about))?.[0] ?? ('other' as SocialPlatform),
    type: TYPE_WORDS.find(([, re]) => re.test(about))?.[0] ?? ('post' as DraftType),
    title: task.title.slice(0, 200),
    body: output,
    hashtags,
    imageUrls: artifacts.filter((a) => a.type === 'image' && a.url).map((a) => a.url!).slice(0, 10),
    notes: 'Saved automatically from the Creator Agent\'s result.',
  };
}

function dedupeSources(sources: Source[]): Source[] {
  const seen = new Map<string, Source>();
  for (const s of sources) if (s.url && !seen.has(s.url)) seen.set(s.url, s);
  return [...seen.values()].slice(0, 50);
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
  await notify(uid, { kind: 'plan_failed', title: 'A plan hit a problem', body: error, href: '/dashboard/agent', campaignId: task.campaignId });
  await saveChatMessage(uid, task.campaignId, MASTER_ID, {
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
      summary = await withUserAI(uid, () => summarizePlan({ settings, goal: plan.goal, tasks: live }));
    } catch (error) {
      // Still deliver the work if the summary fails.
      console.error(`Summary for plan ${planId} failed:`, error);
      summary = `The team finished "${plan.goal}". Here is the work:\n\n${live.map((t) => `**${agentName(t.agentType)} · ${t.title}**\n${t.output}`).join('\n\n')}`;
    }
    const artifacts = await getArtifacts(uid, live.flatMap((t) => t.artifactIds));
    const images = artifacts.filter((a) => a.type === 'image' && a.url);
    const drafts = live.reduce((n, t) => n + t.draftIds.length, 0);
    const research = live.reduce((n, t) => n + t.researchIds.length, 0);
    const saved = [
      drafts && `${drafts} draft${drafts === 1 ? '' : 's'}`,
      research && `${research} research note${research === 1 ? '' : 's'}`,
      artifacts.length && `${artifacts.length} file${artifacts.length === 1 ? '' : 's'} and image${artifacts.length === 1 ? '' : 's'}`,
    ].filter(Boolean);
    if (saved.length) summary += `\n\n_Saved: ${saved.join(', ')}. Find them under Tasks._`;
    const repeating = live.filter((t) => t.status === 'pending' && t.repeat);
    if (repeating.length) {
      summary += `\n\n_${repeating.length === 1 ? 'One task repeats' : `${repeating.length} tasks repeat`} on schedule; you'll find each run under Tasks._`;
    }
    await savePlanSummary(uid, planId, summary);
    await notify(uid, { kind: 'plan_done', title: 'Your AI team finished', body: plan.goal, href: '/dashboard/agent', campaignId: live[0]?.campaignId ?? null });
    await saveChatMessage(uid, plan.campaignId, MASTER_ID, {
      from: 'agent',
      kind: 'summary',
      planId,
      text: summary,
      // The plan's images, shown with the summary.
      attachments: images.slice(0, 8).map((a) => ({ type: 'image' as const, url: a.url!, name: a.name })),
    });
  }

  if (live.length > 0 && live.every((t) => t.status === 'done')) {
    if (await transitionPlan(uid, planId, ['running'], 'completed')) {
      await addEvent(uid, { planId, taskId: null, type: 'status', from: 'system', to: null, text: 'Plan completed', status: 'completed' });
    }
  }
}
