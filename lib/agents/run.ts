import 'server-only';
import { RunState, run, type RunResult } from '@openai/agents';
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

const MAX_TURNS_SANDBOX = 60;
const MAX_TURNS = 12;

const maxTurnsFor = (id: SpecialistId) => (definitionOf(id).usesSandbox ? MAX_TURNS_SANDBOX : MAX_TURNS);

export function buildTaskPrompt(ctx: AgentTaskContext): string {
  const { task } = ctx;
  const dependencies = ctx.finished.filter((t) => task.dependsOn.includes(t.id));
  const parts = [`# Your task: ${task.title}\n${task.instructions}`, `# The user's overall request\n${ctx.goal}`];
  if (dependencies.length) {
    parts.push(
      `# Work from teammates to build on\n${dependencies.map((d: Task) => `## ${agentName(d.agentType)}: ${d.title}\n${clip(d.output ?? '', 6000)}`).join('\n\n')}`,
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

  if (ctx.result) {
    return { kind: 'done', output: ctx.result.details || ctx.result.summary, summary: ctx.result.summary, artifacts: ctx.result.artifacts };
  }
  // The agent answered without report_result: take its text as the deliverable.
  const text = typeof result.finalOutput === 'string' ? result.finalOutput.trim() : '';
  if (!text || text === 'WAITING') throw new Error('The agent returned no work.');
  return { kind: 'done', output: text, summary: text.split('\n')[0].slice(0, 280), artifacts: ctx.generated };
}

/** Starts a run of the task's agent. */
export async function runAgentTask(ctx: AgentTaskContext): Promise<AgentRunOutcome> {
  const agent = getTaskAgent(ctx.agentType);
  const result = await run(agent, buildTaskPrompt(ctx), { context: ctx, maxTurns: maxTurnsFor(ctx.agentType) });
  return outcomeOf(result);
}

/** Continues a paused run: loads its RunState, approves the user action, and runs on. */
export async function resumeAgentTask(agentType: SpecialistId, serialized: string): Promise<AgentRunOutcome> {
  const agent = getTaskAgent(agentType);
  const state = await RunState.fromString(agent, serialized);
  for (const item of state.getInterruptions()) state.approve(item);
  const result = await run(agent, state, { maxTurns: maxTurnsFor(agentType) });
  return outcomeOf(result);
}
