import 'server-only';
import type { AgentSettings } from '@/lib/agent-settings';
import type { Artifact, ArtifactDraft, SpecialistId, Task, WaitingFor } from '@/lib/orchestration/types';

// The context every specialist run carries. It is plain JSON on purpose: when a run pauses for the
// user, the Agents SDK serializes it inside the RunState, and it comes back intact on resume.
// Tools read who/what/where from it and record what they produced in it.

export type AgentTaskContext = {
  uid: string;
  campaignId: string | null;
  planId: string;
  taskId: string;
  runId: string;
  agentType: SpecialistId;
  settings: AgentSettings;
  campaignName: string | null;
  userName: string | null;
  goal: string;
  task: Task;
  /** Finished tasks in the plan (dependencies are picked from these). */
  finished: Task[];
  /** Artifacts handed over from the tasks this one depends on. */
  handoff: Artifact[];
  usesSandbox: boolean;

  // Mutable state, written by tools during the run.
  questions: number;
  updates: number;
  /** Set when ask_master passed a question to the user: the run stops and the task waits. */
  escalation: string | null;
  /** Images generated this run, so they're returned even if the agent forgets to report them. */
  generated: ArtifactDraft[];
  /** Set by report_result: the run's structured result. */
  result: AgentResult | null;
};

export type AgentResult = { summary: string; details: string; data: unknown; artifacts: ArtifactDraft[] };

/** How a run ended, as the orchestration sees it. */
export type AgentRunOutcome =
  | { kind: 'done'; output: string; summary: string; artifacts: ArtifactDraft[] }
  | { kind: 'needs_input'; question: string }
  | { kind: 'waiting_for_user'; runState: string; waitingFor: Omit<WaitingFor, 'since' | 'expiresAt'> };

/** The tools' view of the run context (the SDK passes `RunContext<AgentTaskContext>`). */
export const ctxOf = (runContext: unknown): AgentTaskContext => {
  const ctx = (runContext as { context?: AgentTaskContext } | undefined)?.context;
  if (!ctx) throw new Error('Agent tool called without a task context.');
  return ctx;
};
