import 'server-only';
import { specialistModel, withModel } from '@/lib/ai/models';
import { withUserAI } from '@/lib/integrations/ai-keys';
import { Agent, RunState, run, type AgentInputItem, type RunErrorHandlers, type RunResult } from '@openai/agents';

import { clip, agentName } from '@/lib/ai/master-review';
import type { SpecialistId, Task } from '@/lib/orchestration/types';
import type { AgentRunOutcome, AgentTaskContext } from './context';
import { definitionOf, getTaskAgent } from './registry';
import type { UserActionRequest } from './tools/interaction';

// Runs a specialist on a task with the OpenAI Agents SDK, and resumes a run that paused for the user.
//
// A run ends in one of three ways:
//   done              the agent called report_result (or answered in text)
//   needs_input       ask_master passed a question to the user
//   waiting_for_user  request_user_action interrupted the run; its RunState is returned to be saved
// Model and network errors are thrown, so the Inngest step that called this retries.
//
// Each agent has a time budget (a few minutes, see the registry). Tools remind the agent as the
// deadline nears and stop browsing once it passes; a hard stop shortly after the deadline ends
// the run and the result is written from what the agent gathered. Time spent waiting for the user
// doesn't count.

// Turn limits sit above the step budget (lib/agents/guidance), which asks the agent to wrap up
// first; hitting the limit still produces a result (see wrapUp).
const MAX_TURNS_SANDBOX = 70;
const MAX_TURNS = 14;
/** How long after the deadline the run is stopped outright. */
const HARD_STOP_GRACE_MS = 75_000;
/** A resumed run gets at least this much time, even if the budget was nearly spent before the pause. */
const MIN_RESUME_MS = 2 * 60_000;

const BROWSING_RULE = {
  required: 'This task depends on current information: check live sources in the browser before you answer.',
  auto: "Start from your own knowledge and don't browse when you already know the answer (general marketing knowledge, best practice, formulas, writing). Browse only when the task needs facts that change or that you can't be sure of: current trends, a specific account or page, recent news, live numbers.",
  off: "Don't browse the web for this task: the user asked you to work from your own knowledge.",
} as const;

const maxTurnsFor = (id: SpecialistId) => (definitionOf(id).usesSandbox ? MAX_TURNS_SANDBOX : MAX_TURNS);

export function buildTaskPrompt(ctx: AgentTaskContext): string {
  const { task } = ctx;
  const dependencies = ctx.finished.filter((t) => task.dependsOn.includes(t.id));
  const parts = [`# Your task: ${task.title}\n${task.instructions}`, `# The user's overall request\n${ctx.goal}`];
  if (task.notes.length) {
    parts.push(
      `# Information the user added to this task (it takes priority over the instructions above)\n${task.notes.map((n) => `- ${n.text}`).join('\n')}`,
    );
  }
  if (ctx.usesSandbox) parts.push(`# Browsing\n${BROWSING_RULE[ctx.browsing]}`);
  if (dependencies.length) {
    parts.push(
      `# Work from teammates to build on\n${dependencies.map((d: Task) => `## ${agentName(d.agentType)}: ${d.title}\n${clip(d.output ?? '', 6000)}`).join('\n\n')}`,
    );
  }
  if (ctx.handoffDrafts.length) {
    parts.push(
      `# Drafts from teammates (saved posts to use)\n${ctx.handoffDrafts
        .map((d) => `- [draft_id ${d.id} · ${d.platform} ${d.type}] ${d.title}: ${clip(d.body, 600)}${d.hashtags.length ? ` ${d.hashtags.join(' ')}` : ''}${d.imageUrls.length ? ` (images: ${d.imageUrls.join(', ')})` : ''}`)
        .join('\n')}`,
    );
  }
  if (ctx.handoff.length) {
    parts.push(
      `# Files and assets from teammates\n${ctx.handoff
        .map((a) => `- [${a.type}] ${a.name}${a.url ? ` — ${a.url}` : ''}${a.sandboxPath ? ` (on the computer: ${a.sandboxPath})` : ''}`)
        .join('\n')}`,
    );
  }
  const answered = task.clarifications.filter((c) => c.answer);
  if (answered.length) parts.push(`# Answers to your earlier questions\n${answered.map((c) => `- Q: ${c.question}\n  A: ${c.answer}`).join('\n')}`);
  if (task.feedback) {
    parts.push(
      `# Revision requested\n${task.output ? `Your previous version:\n${clip(task.output, 6000)}\n\n` : ''}Feedback to apply: ${task.feedback}\nDeliver the full revised work.`,
    );
  }
  return parts.join('\n\n');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SDK's result generics don't line up across start/resume
function outcomeOf(result: RunResult<any, any>): AgentRunOutcome {
  const ctx = result.runContext.context as AgentTaskContext;

  const interruption = result.interruptions?.[0];
  if (interruption) {
    // Remember when it paused, so the rest of the time budget is kept for after the user's action.
    ctx.pausedAt = Date.now();
    const raw = interruption.rawItem as { arguments?: string };
    let request: Partial<UserActionRequest> = {};
    try {
      request = JSON.parse(raw.arguments ?? '{}');
    } catch {
      // Keep the defaults below.
    }
    return {
      kind: 'waiting_for_user',
      runState: result.state.toString(),
      waitingFor: { kind: request.kind ?? 'other', reason: request.reason ?? 'The agent needs you to do something on the computer.', url: request.url ?? null },
    };
  }

  if (ctx.escalation) return { kind: 'needs_input', question: ctx.escalation };

  if (ctx.result) return done(ctx, ctx.result.details || ctx.result.summary, ctx.result.summary, ctx.result.data, ctx.result.artifacts);
  // The agent answered without report_result: take its text as the deliverable. Models sometimes
  // write the report as JSON instead of calling the tool; read it the same way.
  const text = typeof result.finalOutput === 'string' ? result.finalOutput.trim() : '';
  if (!text || text === 'WAITING') {
    // Nothing written at the end, but work was saved along the way: report that rather than fail.
    const saved = savedWorkSummary(ctx);
    if (saved) return done(ctx, saved, saved.split('\n')[0], null, ctx.generated);
    throw new Error('The agent returned no work.');
  }
  const reported = parseReport(text);
  if (reported) return done(ctx, reported.details, reported.summary, null, ctx.generated);
  return done(ctx, text, text.split('\n')[0].slice(0, 280), null, ctx.generated);
}

/** What the run saved (drafts, research, images, sources), as a result text; null if nothing. */
function savedWorkSummary(ctx: AgentTaskContext): string | null {
  const drafts = Object.keys(ctx.draftKeys ?? {}).map((k) => k.split('|').slice(1).join('|'));
  const lines: string[] = [];
  if (drafts.length) lines.push(`Saved ${drafts.length} draft${drafts.length === 1 ? '' : 's'}: ${drafts.join(', ')}.`);
  if (ctx.researchIds.length) lines.push(`Saved ${ctx.researchIds.length} research note${ctx.researchIds.length === 1 ? '' : 's'}.`);
  for (const g of ctx.generated) lines.push(`- Image: [${g.name}](${g.url})`);
  if (ctx.sources.length) lines.push('Sources:', ...ctx.sources.slice(-8).map((s) => `- ${s.title ? `${s.title} — ` : ''}${s.url}`));
  return lines.length ? lines.join('\n') : null;
}

/** A one-line plain-text summary: markdown and bare headings are cleaned up, falling back to the output. */
function cleanSummary(summary: string, output: string): string {
  const plain = (t: string) => t.replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim();
  const s = plain(summary);
  if (s.length >= 25) return s.slice(0, 280);
  const line = output.split('\n').map(plain).find((l) => l.length >= 25);
  return (line ?? (s || plain(output))).slice(0, 280);
}

function done(ctx: AgentTaskContext, output: string, rawSummary: string, data: unknown, artifacts: AgentTaskContext['generated'], timedOut = false): AgentRunOutcome {
  const summary = cleanSummary(rawSummary, output);
  // Generated images always come back, even if the agent forgot to list them.
  const all = [...artifacts];
  for (const g of ctx.generated) if (!all.some((a) => a.url === g.url)) all.push(g);
  return { kind: 'done', output, summary, data, artifacts: all, sources: ctx.sources, draftIds: ctx.draftIds, researchIds: ctx.researchIds, timedOut };
}

/**
 * The hard time limit stopped the run: the result is written from what the agent gathered (drafts,
 * research, images and sources are already saved), so the task still finishes on time.
 */
function timedOutResult(ctx: AgentTaskContext): AgentRunOutcome {
  if (ctx.result) return done(ctx, ctx.result.details || ctx.result.summary, ctx.result.summary, ctx.result.data, ctx.result.artifacts, true);
  const lines = [`**${agentName(ctx.agentType)} reached its time limit**, so this is what it had so far.`];
  if (ctx.draftIds.length) lines.push(`- ${ctx.draftIds.length} draft${ctx.draftIds.length === 1 ? '' : 's'} saved (see Tasks).`);
  if (ctx.researchIds.length) lines.push(`- ${ctx.researchIds.length} research note${ctx.researchIds.length === 1 ? '' : 's'} saved (see Tasks).`);
  if (ctx.generated.length) lines.push(...ctx.generated.map((g) => `- Image: [${g.name}](${g.url})`));
  if (ctx.sources.length) lines.push('', '**Sources checked:**', ...ctx.sources.slice(-10).map((s) => `- ${s.title ? `${s.title} — ` : ''}${s.url}`));
  if (lines.length === 1) lines.push('Nothing was finished in time. Retry the task, or ask the Master Agent to narrow it down.');
  const text = lines.join('\n');
  return done(ctx, text, `${agentName(ctx.agentType)} reached its time limit; partial results saved.`, null, ctx.generated, true);
}

/** Runs the agent until it reports, pauses, or hits the hard time limit. */
async function runUntilDeadline(ctx: AgentTaskContext, start: () => Promise<RunResult<any, any>>): Promise<AgentRunOutcome> {
  try {
    return outcomeOf(await start());
  } catch (error) {
    if (Date.now() >= ctx.deadlineAt) {
      console.warn(`${ctx.agentType} run ${ctx.runId} hit its time limit:`, error instanceof Error ? error.message : error);
      return timedOutResult(ctx);
    }
    throw error;
  }
}

const hardStop = (ctx: AgentTaskContext) => AbortSignal.timeout(Math.max(ctx.deadlineAt - Date.now(), 30_000) + HARD_STOP_GRACE_MS);

let wrapUpAgent: Agent | null = null;

/**
 * Out of turns: rather than failing, the work so far is written up as the result (from the run's
 * history), noting what is unfinished. Falls back to the agent's last messages.
 */
async function wrapUp(ctx: AgentTaskContext, history: AgentInputItem[]): Promise<string> {
  wrapUpAgent ??= new Agent({
    name: 'Wrap-up',
    instructions:
      'You are finishing a social media task that ran out of steps. From the conversation so far, write the best possible deliverable for the user (markdown): what was found or made, with sources and links, and a short note on what is unfinished. No preamble.',
    ...withModel(specialistModel()),
  });
  let text = '';
  try {
    const res = await run(wrapUpAgent, [...history, { role: 'user', content: 'Write the deliverable now.' } as AgentInputItem], { maxTurns: 1 });
    text = typeof res.finalOutput === 'string' ? res.finalOutput.trim() : '';
  } catch (error) {
    console.error('Wrap-up after max turns failed:', error);
  }
  if (!text) {
    const said = history
      .filter((i) => (i as { role?: string }).role === 'assistant')
      .map((i) => JSON.stringify((i as { content?: unknown }).content ?? ''))
      .slice(-3);
    text = `The agent ran out of steps before finishing. Its last notes:\n${said.join('\n') || '(none)'}`;
  }
  ctx.result ??= { summary: text.split('\n')[0].slice(0, 280), details: text, data: null, artifacts: [...ctx.generated] };
  ctx.sources = ctx.sources ?? [];
  return text;
}

// Typed loosely: resumed runs carry their context inside the RunState, typed as unknown by the SDK.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const errorHandlers: RunErrorHandlers<any, ReturnType<typeof getTaskAgent>> = {
  maxTurns: async ({ context, runData }) => ({ finalOutput: await wrapUp(context.context as AgentTaskContext, runData.history) }),
};

/** A report written as JSON text ({ summary, details }), possibly in a code fence. */
function parseReport(text: string): { summary: string; details: string } | null {
  const body = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  if (!body.startsWith('{')) return null;
  try {
    const data = JSON.parse(body) as { summary?: unknown; details?: unknown };
    if (typeof data.details !== 'string' || !data.details.trim()) return null;
    return { summary: typeof data.summary === 'string' ? data.summary : data.details.split('\n')[0].slice(0, 280), details: data.details };
  } catch {
    return null;
  }
}

/** Starts a run of the task's agent. */
export async function runAgentTask(ctx: AgentTaskContext): Promise<AgentRunOutcome> {
  const agent = getTaskAgent(ctx.agentType);
  // The user's own AI keys power the whole run.
  return withUserAI(ctx.uid, () =>
    runUntilDeadline(ctx, () => run(agent, buildTaskPrompt(ctx), { context: ctx, maxTurns: maxTurnsFor(ctx.agentType), errorHandlers, signal: hardStop(ctx) })),
  );
}

/** Continues a paused run: loads its RunState, approves the user action, and runs on. */
export async function resumeAgentTask(agentType: SpecialistId, serialized: string): Promise<AgentRunOutcome> {
  const agent = getTaskAgent(agentType);
  const state = await RunState.fromString(agent, serialized);
  // The time spent waiting for the user doesn't count against the agent's budget.
  const ctx = state._context.context as AgentTaskContext;
  if (ctx.pausedAt) ctx.deadlineAt = Date.now() + Math.max(ctx.deadlineAt - ctx.pausedAt, MIN_RESUME_MS);
  ctx.pausedAt = null;
  for (const item of state.getInterruptions()) state.approve(item);
  return withUserAI(ctx.uid, () => runUntilDeadline(ctx, () => run(agent, state, { maxTurns: maxTurnsFor(agentType), errorHandlers, signal: hardStop(ctx) })));
}
