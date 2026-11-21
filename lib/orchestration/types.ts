// Shared types for Master Agent orchestration: plans, scheduled tasks, their runs and the activity
// between agents. Imported by both the server (storage, scheduler) and the client (task board), so
// no server code here.
//
// Firestore layout, all scoped to the user:
//   users/{uid}/plans/{planId}        one user request, broken into tasks by the Master Agent
//   users/{uid}/tasks/{taskId}        one assignment: agent, instructions, schedule, repeat rule, status
//   users/{uid}/taskRuns/{runId}      one execution of a task: status, output, timing
//   users/{uid}/taskEvents/{eventId}  assignments, status changes, agent ↔ Master messages, reviews
//   users/{uid}/artifacts/{artifactId} files, images and links agents produced (campaign + task)
//   users/{uid}/drafts/{draftId}       posts, captions, threads, scripts and ideas the Creator saved
//   users/{uid}/research/{researchId}  findings and sources the Research Agent saved
//   users/{uid}/taskRunStates/{runId}  a paused run's saved RunState (chunked), while waiting for the user
//   campaigns/{id}.sandbox             the campaign's shared E2B desktop sandbox (see lib/sandbox)
//
// Background work runs on Inngest (lib/inngest/agent-tasks.ts): a cron queues tasks that are due
// and sends a `task/execute` event per task; the executor waits until the task's time and runs it.

/** Specialist agents that can be assigned tasks (they match `AgentRole.id`). */
export const SPECIALIST_IDS = ['research', 'creator', 'scheduler', 'analytics', 'video'] as const;
export type SpecialistId = (typeof SPECIALIST_IDS)[number];

export const MASTER_ID = 'master' as const;
export type MasterId = typeof MASTER_ID;

/** Every agent the user can chat with. */
export type ChatAgentId = SpecialistId | MasterId;

export function isSpecialistId(value: string): value is SpecialistId {
  return (SPECIALIST_IDS as readonly string[]).includes(value);
}

export function isChatAgentId(value: string): value is ChatAgentId {
  return value === MASTER_ID || isSpecialistId(value);
}

export type PlanStatus =
  | 'awaiting_approval' // waiting for the user's OK (autonomy: "Ask me first")
  | 'running' // tasks are scheduled or running (including future repeats)
  | 'needs_input' // an agent's question was escalated to the user
  | 'completed'
  | 'failed'
  | 'cancelled';

export type TaskStatus =
  | 'draft' // its plan is waiting for approval
  | 'pending' // scheduled: waiting for its time (and its dependencies)
  | 'queued' // due: its task/execute event has been sent
  | 'running'
  | 'needs_input' // a question was passed to the user; answering reruns the task
  | 'waiting_for_user' // paused mid-run for a user action in the sandbox (e.g. a login)
  | 'done' // finished, with no more repeats
  | 'failed'
  | 'expired' // waited for the user too long
  | 'cancelled';

/** Why a run is paused for the user, shown with a "Login now" button. */
export type WaitingFor = {
  kind: 'login' | 'captcha' | 'confirm' | 'other';
  reason: string;
  url: string | null;
  since: number;
  expiresAt: number;
};

export const ARTIFACT_TYPES = ['image', 'file', 'link', 'text', 'data'] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

/** Something an agent produced, linked to its campaign and task, and handed to later tasks. */
export type Artifact = {
  id: string;
  campaignId: string | null;
  /** Null for files saved when the campaign ended (not from one task). */
  planId: string | null;
  taskId: string | null;
  runId: string | null;
  agentType: SpecialistId | null;
  type: ArtifactType;
  name: string;
  url: string | null;
  sandboxPath: string | null;
  mimeType: string | null;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: number;
};

/** An artifact as an agent reports it, before it is saved. */
export type ArtifactDraft = Pick<Artifact, 'type' | 'name' | 'url' | 'sandboxPath' | 'mimeType' | 'metadata'>;

export type SandboxState = 'none' | 'creating' | 'running' | 'paused' | 'killed';

export const REPEAT_UNITS = ['hour', 'day', 'week', 'month'] as const;
export type RepeatUnit = (typeof REPEAT_UNITS)[number];

/** How a task repeats. Occurrences are counted from `anchor`, in the user's time zone. */
export type RepeatRule = {
  every: number;
  unit: RepeatUnit;
  /** Stop after this time (ms), or null. */
  until: number | null;
  /** Total number of runs, or null. */
  count: number | null;
  /** IANA time zone, so "every day at 9am" stays at 9am across daylight saving changes. */
  timeZone: string;
  /** The first scheduled run (ms). */
  anchor: number;
};

export type Clarification = { question: string; answer: string | null; askedAt: number };

/** Information the user added to a task after it was assigned (the task is updated, not replaced). */
export type TaskNote = { text: string; at: number };

/**
 * Whether the agent browses the web for the task:
 *   auto      use its own knowledge, and browse for anything current or uncertain (default)
 *   required  check live sources (the task depends on current information)
 *   off       don't browse (the user said so)
 */
export const BROWSING_MODES = ['auto', 'required', 'off'] as const;
export type BrowsingMode = (typeof BROWSING_MODES)[number];

export type Plan = {
  id: string;
  campaignId: string | null;
  goal: string;
  status: PlanStatus;
  /** The Master Agent's report, posted once every task has run. */
  summary: string | null;
  error: string | null;
  timeZone: string;
  createdAt: number;
  updatedAt: number;
};

export type Task = {
  id: string;
  planId: string;
  campaignId: string | null;
  /** The sandbox the task last ran in. */
  sandboxId: string | null;
  agentType: SpecialistId;
  title: string;
  instructions: string;
  /** Ids of tasks that must have run before this one starts. Their outputs are passed in. */
  dependsOn: string[];
  status: TaskStatus;
  /** When the next run is due (ms). */
  scheduledAt: number;
  repeat: RepeatRule | null;
  /** For repeating tasks: the next run after the latest one, or null when the series is over. */
  nextRunAt: number | null;
  /** The run currently queued or running; also the task/execute event id. */
  runId: string | null;
  /** Completed runs. */
  runCount: number;
  lastRunAt: number | null;
  /** When the current run started (ms). */
  startedAt: number | null;
  /** What the agent is doing right now, e.g. "Opening instagram.com". */
  currentStep: string | null;
  waitingFor: WaitingFor | null;
  /** Artifacts of the latest run. */
  artifactIds: string[];
  /** Drafts and research saved by the latest run. */
  draftIds: string[];
  researchIds: string[];
  /** One-line summary of the latest result. */
  summary: string | null;
  /** Latest result. */
  output: string | null;
  error: string | null;
  /** Feedback from the user, applied on the next run. */
  feedback: string | null;
  clarifications: Clarification[];
  /** Extra information from the user, in the order it was added. */
  notes: TaskNote[];
  browsing: BrowsingMode;
  order: number;
  createdAt: number;
};

export type TaskRunStatus = 'running' | 'done' | 'failed' | 'needs_input' | 'waiting_for_user' | 'expired' | 'cancelled';

/** One execution of a task, kept as its result record: easy to find by campaign, agent or task. */
export type TaskRun = {
  id: string;
  taskId: string;
  planId: string;
  campaignId: string | null;
  agentType: SpecialistId | null;
  title: string;
  status: TaskRunStatus;
  scheduledAt: number;
  startedAt: number;
  finishedAt: number | null;
  summary: string | null;
  output: string | null;
  /** Structured result data the agent reported (JSON). */
  data: unknown;
  sources: Source[];
  artifactIds: string[];
  draftIds: string[];
  researchIds: string[];
  error: string | null;
};

/** A web page an agent used. */
export type Source = { url: string; title: string | null };

export const SOCIAL_PLATFORMS = ['instagram', 'youtube', 'x', 'linkedin', 'facebook', 'pinterest', 'threads', 'reddit', 'other'] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export const DRAFT_TYPES = ['post', 'caption', 'thread', 'reel_script', 'story', 'carousel', 'idea', 'other'] as const;
export type DraftType = (typeof DRAFT_TYPES)[number];

/** A piece of content the Creator Agent wrote, saved for the user to review and schedule. */
export type Draft = {
  id: string;
  campaignId: string | null;
  planId: string | null;
  taskId: string | null;
  runId: string | null;
  platform: SocialPlatform;
  type: DraftType;
  title: string;
  body: string;
  hashtags: string[];
  imageUrls: string[];
  notes: string | null;
  /** Set when the draft is a Video Studio project's video (edit it there). */
  videoProjectId: string | null;
  /** draft → (later) scheduled / published; discarded when a revision replaced it. */
  status: 'draft' | 'discarded';
  createdAt: number;
};

/** Findings the Research Agent saved, with their sources. */
export type ResearchItem = {
  id: string;
  campaignId: string | null;
  planId: string | null;
  taskId: string | null;
  runId: string | null;
  title: string;
  summary: string;
  findings: string[];
  platform: SocialPlatform | null;
  sources: Source[];
  tags: string[];
  createdAt: number;
};

export type TaskEventType =
  | 'assigned' // Master → agent
  | 'status' // a status change
  | 'question' // agent → Master
  | 'answer' // Master or user → agent
  | 'escalated' // Master → user
  | 'update' // agent → Master progress note
  | 'info' // user (via Master) → agent: information added to the task
  | 'response' // agent's delivered output
  | 'review'; // Master's review of an output

export type TaskEvent = {
  id: string;
  planId: string;
  taskId: string | null;
  type: TaskEventType;
  from: ChatAgentId | 'user' | 'system';
  to: ChatAgentId | 'user' | null;
  text: string;
  status: TaskStatus | PlanStatus | null;
  createdAt: number;
};

/** A plan with its tasks, recent runs, artifacts, drafts, research and activity, as the task board shows it. */
export type PlanWithTasks = Plan & { tasks: Task[]; runs: TaskRun[]; events: TaskEvent[]; artifacts: Artifact[]; drafts: Draft[]; research: ResearchItem[] };

export const ACTIVE_PLAN_STATUSES: readonly PlanStatus[] = ['awaiting_approval', 'running', 'needs_input'];

/** A task has produced work: it finished, or a repeating task has completed at least one run. */
export const hasRun = (t: Pick<Task, 'status' | 'runCount'>) => t.status === 'done' || t.runCount > 0;

/** Data of the `task/execute` event. */
export type TaskExecuteData = {
  uid: string;
  campaignId?: string | null;
  taskId: string;
  runId: string;
  agentType: SpecialistId;
  /** When to run (ms). */
  scheduledAt: number;
};

export const TASK_EXECUTE_EVENT = 'task/execute';
/** The user finished the action a paused run asked for ("Done"). Data: { uid, taskId, runId }. */
export const TASK_USER_DONE_EVENT = 'task/user-done';
/** A campaign ended: save its sandbox files, then kill the sandbox. Data: { uid, campaignId }. */
export const CAMPAIGN_ENDED_EVENT = 'campaign/ended';

/** One agent's live status in a campaign, as the office, roster and popovers show it. */
export type AgentStatus = {
  agentType: SpecialistId;
  /** idle = no current or recent task. */
  status: TaskStatus | 'idle';
  task: { id: string; planId: string; title: string } | null;
  currentStep: string | null;
  /** Start of the current run, or when the task finished; for the elapsed timer. */
  startedAt: number | null;
  finishedAt: number | null;
  waitingFor: WaitingFor | null;
  error: string | null;
  /** Start of the latest output, for done tasks. */
  summary: string | null;
  artifactCount: number;
  artifacts: Artifact[];
};

export type CampaignAgentStatus = {
  campaignId: string;
  sandbox: {
    state: SandboxState;
    lockedBy: 'agent' | 'user' | null;
    agentType: SpecialistId | null;
    /** Whether the Computer tab's live view adds anything: false when the browser is a visible window on this machine (you watch it there). */
    liveView: boolean;
  };
  agents: AgentStatus[];
  /** Server time, so clients can compute elapsed time without trusting their clock. */
  now: number;
};
