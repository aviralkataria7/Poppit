import 'server-only';
import { Agent, run } from '@openai/agents';
import { z } from 'zod';
import type { AgentSettings } from '@/lib/agent-settings';
import { AGENT_ROLES } from '@/lib/agent-roles';
import type { Task } from '@/lib/orchestration/types';
import { initAgentsSdk } from './openai-client';
import { masterModel } from './models';
import { REVIEW_INSTRUCTIONS, buildConsultInstructions, buildSummaryInstructions } from './agent-instructions';

// The Master Agent's work behind the scenes, while a plan runs: answering specialists' questions,
// reviewing their deliverables, and writing the final report for the user. Each is a single model
// call; consult and review return structured output.

const consultSchema = z.object({
  answer: z.string(),
  needs_user: z.boolean(),
  question_for_user: z.string(),
});
const reviewSchema = z.object({ approved: z.boolean(), feedback: z.string() });

type SettingsContext = { settings: AgentSettings };

let agents: {
  consult: Agent<SettingsContext, typeof consultSchema>;
  review: Agent<SettingsContext, typeof reviewSchema>;
  summary: Agent<SettingsContext>;
} | null = null;

function getAgents() {
  if (!agents) {
    initAgentsSdk();
    const model = { model: masterModel() };
    agents = {
      consult: new Agent<SettingsContext, typeof consultSchema>({
        name: 'Master Agent',
        instructions: (rc) => buildConsultInstructions(rc.context.settings.autonomy),
        outputType: consultSchema,
        ...model,
      }),
      review: new Agent<SettingsContext, typeof reviewSchema>({ name: 'Master Agent', instructions: REVIEW_INSTRUCTIONS, outputType: reviewSchema, ...model }),
      summary: new Agent<SettingsContext>({ name: 'Master Agent', instructions: (rc) => buildSummaryInstructions(rc.context.settings), ...model }),
    };
  }
  return agents;
}

export const agentName = (id: string) => AGENT_ROLES.find((r) => r.id === id)?.name ?? id;

/** Shortens long text for prompts, keeping the start (where the substance usually is). */
export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n…[cut for length]`;
}

function describeTask(task: Task) {
  const parts = [`Task for the ${agentName(task.agentType)}: ${task.title}\nOriginal instructions: ${task.instructions}`];
  // What the user said later wins over the original instructions (e.g. "skip the first one").
  const answered = task.clarifications.filter((c) => c.answer);
  const later = [
    ...task.notes.map((n) => `- ${n.text}`),
    ...answered.map((c) => `- Q: ${c.question}\n  A: ${c.answer}`),
    ...(task.feedback ? [`- Revision requested: ${task.feedback}`] : []),
  ];
  if (later.length) parts.push(`Later information from the user, oldest first (it overrides the original instructions wherever they disagree):\n${later.join('\n')}`);
  return parts.join('\n\n');
}

export type ConsultResult = { kind: 'answer'; answer: string } | { kind: 'escalate'; question: string };

/** A specialist asks the Master Agent a question mid-task: answer it, or pass it to the user. */
export async function consultMaster(input: {
  settings: AgentSettings;
  goal: string;
  task: Task;
  question: string;
  finished: Task[];
}): Promise<ConsultResult> {
  const answered = input.task.clarifications.filter((c) => c.answer);
  const prompt = [
    `The user's request: ${input.goal}`,
    describeTask(input.task),
    answered.length ? `Earlier answers:\n${answered.map((c) => `- Q: ${c.question}\n  A: ${c.answer}`).join('\n')}` : '',
    input.finished.length
      ? `Finished work from the team:\n${input.finished.map((t) => `## ${agentName(t.agentType)}: ${t.title}\n${clip(t.output ?? '', 1500)}`).join('\n\n')}`
      : '',
    `Question from the ${agentName(input.task.agentType)}: ${input.question}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const result = await run(getAgents().consult, prompt, { context: { settings: input.settings }, maxTurns: 1 });
  const out = result.finalOutput;
  if (!out) throw new Error('The Master Agent gave no answer.');
  if (out.needs_user || !out.answer.trim()) {
    return { kind: 'escalate', question: out.question_for_user.trim() || input.question };
  }
  return { kind: 'answer', answer: out.answer.trim() };
}

/** Reviews a deliverable before it counts as done. */
export async function reviewDeliverable(input: { settings: AgentSettings; goal: string; task: Task; output: string }) {
  const prompt = `The user's request: ${input.goal}\n\n${describeTask(input.task)}\n\nDeliverable:\n${clip(input.output, 12000)}`;
  const result = await run(getAgents().review, prompt, { context: { settings: input.settings }, maxTurns: 1 });
  const out = result.finalOutput;
  if (!out) throw new Error('The review returned nothing.');
  return { approved: out.approved, feedback: out.feedback.trim() };
}

/** The final report to the user, built from every task's output. */
export async function summarizePlan(input: { settings: AgentSettings; goal: string; tasks: Task[] }): Promise<string> {
  const work = input.tasks.map((t) => `## ${agentName(t.agentType)}: ${t.title}\n${clip(t.output ?? '', 6000)}`).join('\n\n');
  const prompt = `The user's request: ${input.goal}\n\nThe team's finished work:\n\n${work}`;
  const result = await run(getAgents().summary, prompt, { context: { settings: input.settings }, maxTurns: 1 });
  const text = typeof result.finalOutput === 'string' ? result.finalOutput.trim() : '';
  if (!text) throw new Error('The summary was empty.');
  return text;
}
