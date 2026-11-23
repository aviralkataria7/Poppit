import 'server-only';
import type { Brand } from '@/lib/brand';
import { Agent, assistant, run, tool, user, type AgentInputItem } from '@openai/agents';
import { z } from 'zod';
import type { AgentSettings } from '@/lib/agent-settings';
import { BROWSING_MODES, REPEAT_UNITS, SPECIALIST_IDS, type PlanWithTasks } from '@/lib/orchestration/types';
import { getTask } from '@/lib/orchestration/store';
import { addTaskInfo, answerQuestion, approvePlan, cancelPlan, rerunTask, startPlan, type ActionResult } from '@/lib/orchestration/service';
import { getPostingAccounts } from '@/lib/integrations/store';
import { initAgentsSdk } from './openai-client';
import { masterModel } from './models';
import { withUserAI } from '@/lib/integrations/ai-keys';
import { buildMasterInstructions } from './agent-instructions';
import type { ChatTurn } from './agents';
import { documentLines, type MessageDocument } from '@/lib/chat-documents';
import { isLocalRun } from '@/lib/local-media';

// The Master Agent in its chat with the user. It coordinates the team through tools: creating
// plans (tasks, assignments and dependencies), approving or cancelling them, passing on the
// user's answers to specialists' questions, rerunning tasks and reading results. The tools call
// the same orchestration service as the task board.

export type MasterRunContext = {
  uid: string;
  campaignId: string | null;
  campaignName: string | null;
  userName: string | null;
  settings: AgentSettings;
  /** The user's IANA time zone; schedules are planned and shown in it. */
  timeZone: string;
  /** Recent plans, newest first, shown to the model so it can track progress. */
  plans: PlanWithTasks[];
  /** Ids of plans created during this reply, so one message never starts two plans. */
  createdPlans: string[];
  /** The campaign's brand profile. */
  brand?: Brand | null;
  /** Filled in by streamMasterReply: the user's connected accounts (publishing is the Scheduler Agent's job). */
  accounts?: { connected: boolean; accounts: { platform: string; label: string }[] };
  /** How many actions (plans, answers, task changes) succeeded during this reply. */
  actionsTaken?: number;
  /**
   * Text files the user attached to this message or recently. Specialists can't see the chat, so
   * the tools that hand work to them pass these on.
   */
  documents?: MessageDocument[];
  /** How the campaign's recent posts were spaced, for "post them the same way as before". */
  postingPattern?: string | null;
  /** Filled in by streamMasterReply: Poppit runs on the user's computer, so files there can be posted. */
  localFiles?: boolean;
};

/** Appends the user's attached text files to what a specialist reads, so it never has to ask for them. */
const withDocuments = (ctx: MasterRunContext, text: string) =>
  ctx.documents?.length ? `${text}${documentLines(ctx.documents).replace('Text files the user attached:', 'Text files the user attached (full contents; use them, never ask the user for them):')}` : text;

const ctxOf = (runContext: unknown) => (runContext as { context: MasterRunContext }).context;
/** A tool's result for the model; successful actions are counted (see claimsWithoutAction). */
const report = (ctx: MasterRunContext, r: ActionResult) => {
  if (r.ok) ctx.actionsTaken = (ctx.actionsTaken ?? 0) + 1;
  return r.ok ? r.message : `Couldn't do that: ${r.error}`;
};
/**
 * When the model used a task id that doesn't exist: the ids it can use, and what to do instead.
 * Ids are internal, so it must never ask the user for one.
 */
function unknownTaskHelp(ctx: MasterRunContext): string {
  const tasks = ctx.plans.flatMap((p) => p.tasks.map((t) => `${t.id} [${t.status}] ${t.agentType}: ${t.title}`));
  return [
    "Couldn't do that: there's no task with that id. Never ask the user for a task or plan id; they can't see ids.",
    tasks.length ? `Existing tasks:\n${tasks.slice(0, 30).join('\n')}` : 'There are no existing tasks.',
    'If the request is new work (for example new videos to post, even "the same way as before"), call create_plan with complete instructions instead.',
  ].join('\n');
}
/** A task tool's result, with guidance when the task id was wrong. */
const reportTask = (ctx: MasterRunContext, r: ActionResult) => (!r.ok && r.error === 'No task with that id.' ? unknownTaskHelp(ctx) : report(ctx, r));
/** Plan ids the model may act on: plans it can see, or that it created during this reply. */
const knownPlan = (ctx: MasterRunContext, planId: string) => ctx.createdPlans.includes(planId) || ctx.plans.some((p) => p.id === planId);

/** Parses an ISO 8601 time from the model. Undefined means it couldn't be read. */
function parseTime(value: string | null): number | null | undefined {
  if (value === null || value.trim() === '') return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? undefined : ms;
}

const createPlanTool = tool({
  name: 'create_plan',
  description:
    "Break the user's request into tasks, assign each one to a specialist and schedule it. A task runs at its run_at time once its dependencies have run. Call once per request.",
  parameters: z.object({
    goal: z.string().describe("A short summary of the user's request, e.g. 'Launch week content for the new sneaker'."),
    tasks: z
      .array(
        z.object({
          key: z.string().describe('A short unique label, e.g. "research". Other tasks list it in depends_on.'),
          agent: z.enum(SPECIALIST_IDS).describe('The specialist who does this task.'),
          title: z.string().describe('A short task title.'),
          instructions: z.string().describe('Complete, self-contained instructions: the specialist cannot see this chat.'),
          depends_on: z.array(z.string()).describe('Keys of tasks whose output this task needs. Empty if none.'),
          run_at: z
            .string()
            .nullable()
            .describe('When to run, as ISO 8601 with the UTC offset (e.g. "2026-11-12T09:00:00-05:00"), or null for as soon as possible.'),
          repeat: z
            .object({
              every: z.number().int().describe('Repeat every N units, e.g. 1.'),
              unit: z.enum(REPEAT_UNITS),
              until: z.string().nullable().describe('ISO 8601 time to stop repeating, or null.'),
              count: z.number().int().nullable().describe('Total number of runs, or null.'),
            })
            .nullable()
            .describe('For recurring work only (e.g. a weekly report); null for one-off tasks.'),
          browsing: z
            .enum(BROWSING_MODES)
            .nullable()
            .describe('required: needs current information from the web (trends, live accounts, competitors, news). off: the user said not to browse. auto (or null): the agent decides.'),
        }),
      )
      .min(1),
  }),
  execute: async ({ goal, tasks }, runContext) => {
    const ctx = ctxOf(runContext);
    if (ctx.createdPlans.length > 0) return 'A plan was already created for this message. Tell the user about it instead of creating another.';
    const drafts = [];
    for (const t of tasks) {
      const runAt = parseTime(t.run_at);
      const until = t.repeat ? parseTime(t.repeat.until) : null;
      if (runAt === undefined || until === undefined) return `Couldn't do that: task "${t.key}" has a time that isn't valid ISO 8601.`;
      drafts.push({
        key: t.key,
        agentType: t.agent,
        title: t.title,
        instructions: withDocuments(ctx, t.instructions),
        dependsOn: t.depends_on,
        runAt,
        repeat: t.repeat ? { every: t.repeat.every, unit: t.repeat.unit, until, count: t.repeat.count } : null,
        browsing: t.browsing,
      });
    }
    const result = await startPlan(ctx.uid, {
      campaignId: ctx.campaignId,
      campaignName: ctx.campaignName,
      userName: ctx.userName,
      goal,
      settings: ctx.settings,
      timeZone: ctx.timeZone,
      drafts,
    });
    if (result.ok) ctx.createdPlans.push(result.planId);
    return report(ctx, result);
  },
});

const planIdParams = z.object({ plan_id: z.string() });

const approvePlanTool = tool({
  name: 'approve_plan',
  description: 'Start a plan that is waiting for approval. Only call this after the user clearly agrees to the plan.',
  parameters: planIdParams,
  execute: async ({ plan_id }, runContext) => {
    const ctx = ctxOf(runContext);
    if (!knownPlan(ctx, plan_id)) return 'Unknown plan id.';
    return report(ctx, await approvePlan(ctx.uid, plan_id));
  },
});

const cancelPlanTool = tool({
  name: 'cancel_plan',
  description: 'Stop an active plan when the user asks. Finished work is kept.',
  parameters: planIdParams,
  execute: async ({ plan_id }, runContext) => {
    const ctx = ctxOf(runContext);
    if (!knownPlan(ctx, plan_id)) return 'Unknown plan id.';
    return report(ctx, await cancelPlan(ctx.uid, plan_id));
  },
});

const answerTool = tool({
  name: 'answer_agent_question',
  description: "Pass the user's answer to a specialist that is waiting on a question (a task with status needs_input). The plan then continues.",
  parameters: z.object({ task_id: z.string(), answer: z.string().describe("The user's answer, in full.") }),
  execute: async ({ task_id, answer }, runContext) => reportTask(ctxOf(runContext), await answerQuestion(ctxOf(runContext).uid, task_id, withDocuments(ctxOf(runContext), answer))),
});

const addInfoTool = tool({
  name: 'add_task_info',
  description:
    "Add information the user gave about work that's already assigned (a detail, a correction, a preference, a link) to that existing task. Never create a new plan or task for it. The agent gets it right away if it's working, in its prompt if it hasn't started, and a finished task is redone with it.",
  parameters: z.object({
    task_id: z.string().describe('The existing task the information is for.'),
    info: z.string().describe("The user's information, complete and self-contained (the agent can't see this chat)."),
    browsing: z.enum(BROWSING_MODES).nullable().describe('Set only if the user changed whether the agent should use the web for this task; otherwise null.'),
  }),
  execute: async ({ task_id, info, browsing }, runContext) => reportTask(ctxOf(runContext), await addTaskInfo(ctxOf(runContext).uid, task_id, withDocuments(ctxOf(runContext), info), browsing)),
});

const rerunTool = tool({
  name: 'rerun_task',
  description: "Redo a finished or failed task, with the user's feedback if they gave any. Finished tasks that built on it run again too.",
  parameters: z.object({ task_id: z.string(), feedback: z.string().nullable().describe("What to change, or null for a plain retry.") }),
  execute: async ({ task_id, feedback }, runContext) => reportTask(ctxOf(runContext), await rerunTask(ctxOf(runContext).uid, task_id, feedback)),
});

const outputTool = tool({
  name: 'get_task_output',
  description: "Read a task's full result, to answer the user's questions about it.",
  parameters: z.object({ task_id: z.string() }),
  execute: async ({ task_id }, runContext) => {
    const task = await getTask(ctxOf(runContext).uid, task_id);
    if (!task) return unknownTaskHelp(ctxOf(runContext));
    return task.output ? `[${task.status}] ${task.title}\n\n${task.output}` : `[${task.status}] ${task.title}: no result yet.`;
  },
});

let master: Agent<MasterRunContext> | null = null;

function getMaster() {
  if (!master) {
    initAgentsSdk();
    master = new Agent<MasterRunContext>({
      name: 'Master Agent',
      instructions: (rc) => buildMasterInstructions(rc.context),
      tools: [createPlanTool, approvePlanTool, cancelPlanTool, answerTool, addInfoTool, rerunTool, outputTool],
      model: masterModel(),
    });
  }
  return master;
}

/** Streams the Master Agent's reply. Tool calls run between text chunks. */
export async function streamMasterReply(history: ChatTurn[], context: MasterRunContext, signal?: AbortSignal): Promise<ReadableStream<string>> {
  const input: AgentInputItem[] = history.map((turn) => (turn.role === 'user' ? user(turn.content) : assistant(turn.content)));
  // The Master Agent never publishes itself: it knows which accounts are connected so it can plan
  // a Scheduler Agent task (which schedules the post and saves it to the Posts page).
  const posting = await getPostingAccounts(context.uid).catch(() => ({ connected: false, accounts: [] }));
  context.accounts = { connected: posting.connected, accounts: posting.accounts.map((a) => ({ platform: a.platform, label: a.label })) };
  context.localFiles = isLocalRun();
  // The user's own AI keys answer (an error if they haven't connected them).
  const result = await withUserAI(context.uid, () => run(getMaster(), input, {
    stream: true,
    context,
    signal,
    // Room for a couple of tool calls (e.g. answer a question, then read a result) plus the reply.
    maxTurns: 6,
  }));
  return withActionCheck(result.toTextStream() as unknown as ReadableStream<string>, context);
}

/**
 * Says the reply claims an action ("I've sent it to the Scheduler Agent", "I'm updating the task
 * now") although no action ran during it. Narrow on purpose: past or present claims of acting, not
 * offers ("I can…", "Want me to…").
 */
const ACTION_CLAIM =
  /\b(?:I(?:'|’)ve|I have|I(?:'|’)m|I am|I(?:'|’)ll now|Done\W+I)\s+(?:now\s+|just\s+|also\s+)?(?:sent|sending|updated|updating|passed|passing|handed|handing|queued|queuing|queueing|scheduled|scheduling|started|starting|added|adding|asked|asking|told|telling|re-?run|rerunning|re-?ran|assigned|assigning|applied|applying)\b/i;

export const claimsWithoutAction = (text: string, actionsTaken: number) => actionsTaken === 0 && ACTION_CLAIM.test(text);

/** Passes the reply through and, if it claimed an action that never ran, adds a correction at the end. */
function withActionCheck(source: ReadableStream<string>, context: MasterRunContext): ReadableStream<string> {
  let text = '';
  return source.pipeThrough(
    new TransformStream<string, string>({
      transform(chunk, controller) {
        text += chunk;
        controller.enqueue(chunk);
      },
      flush(controller) {
        if (claimsWithoutAction(text, context.actionsTaken ?? 0)) {
          console.warn('Master Agent claimed an action without calling a tool.');
          controller.enqueue('\n\n_Correction: nothing was actually sent to the team in this reply. Ask again and I’ll apply it._');
        }
      },
    }),
  );
}
