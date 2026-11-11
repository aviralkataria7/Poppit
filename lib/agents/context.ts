import 'server-only';
import type { AgentSettings } from '@/lib/agent-settings';
import type { Brand } from '@/lib/brand';
import type { Artifact, ArtifactDraft, BrowsingMode, Draft, Source, SpecialistId, Task, WaitingFor } from '@/lib/orchestration/types';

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
  /** The user's IANA time zone (from the plan). Older saved runs may not have it. */
  timeZone?: string;
  /** The campaign's brand profile, if filled in. */
  brand?: Brand | null;
  task: Task;
  /** Finished tasks in the plan (dependencies are picked from these). */
  finished: Task[];
  /** Artifacts and drafts handed over from the tasks this one depends on. */
  handoff: Artifact[];
  handoffDrafts: Draft[];
  usesSandbox: boolean;
  /** Whether this task may browse (the user can change it while the task runs). */
  browsing: BrowsingMode;

  /** The run must wrap up by this time (ms): each agent has a time budget. */
  deadlineAt: number;
  /** Set when the run pauses for the user, so the remaining budget is kept on resume. */
  pausedAt: number | null;

  // Mutable state, written by tools during the run.
  /** Pages the agent visited (automatic) and cited. */
  sources: Source[];
  /** Drafts and research items saved during this run. */
  draftIds: string[];
  researchIds: string[];
  /** Draft ids by "platform|title", so saving the same post again updates it instead of duplicating it. */
  draftKeys: Record<string, string>;
  /** Computer and browser actions taken so far (the step budget). */
  steps: number;
  /** How many of the task's notes the agent has already been given. */
  notesSeen: number;
  /** When notes were last checked (ms), to keep reads cheap. */
  notesCheckedAt: number;
  questions: number;
  updates: number;
  /** Set when ask_master passed a question to the user: the run stops and the task waits. */
  escalation: string | null;
  /** Posts the Scheduler Agent scheduled this run (ids), so the same post isn't scheduled twice. */
  scheduledPosts?: { id: string; key: string }[];
  /** Images generated this run, so they're returned even if the agent forgets to report them. */
  generated: ArtifactDraft[];
  /** Set by report_result: the run's structured result. */
  result: AgentResult | null;
};

export type AgentResult = { summary: string; details: string; data: unknown; artifacts: ArtifactDraft[] };

/** How a run ended, as the orchestration sees it. */
export type AgentRunOutcome =
  | {
      kind: 'done';
      output: string;
      summary: string;
      data: unknown;
      artifacts: ArtifactDraft[];
      sources: Source[];
      draftIds: string[];
      researchIds: string[];
      /** The time budget ran out and the result was written from what the agent had. */
      timedOut: boolean;
    }
  | { kind: 'needs_input'; question: string }
  | { kind: 'waiting_for_user'; runState: string; waitingFor: Omit<WaitingFor, 'since' | 'expiresAt'> };

/** The tools' view of the run context (the SDK passes `RunContext<AgentTaskContext>`). */
export const ctxOf = (runContext: unknown): AgentTaskContext => {
  const ctx = (runContext as { context?: AgentTaskContext } | undefined)?.context;
  if (!ctx) throw new Error('Agent tool called without a task context.');
  return ctx;
};
