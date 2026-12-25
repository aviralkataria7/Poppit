import 'server-only';
import { gunzipSync, gzipSync } from 'node:zlib';
import { FieldPath, Timestamp, type DocumentData, type DocumentReference, type DocumentSnapshot, type Query, type QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { liveDocs } from '@/lib/firestore-live';
import { DEFAULT_SETTINGS, type AgentSettings } from '@/lib/agent-settings';
import type { ValidTaskDraft } from './plan-graph';
import { nextRunAfter } from './repeat';
import type {
  Artifact,
  ArtifactDraft,
  Draft,
  ResearchItem,
  Source,
  Plan,
  PlanStatus,
  PlanWithTasks,
  RepeatRule,
  Task,
  TaskEvent,
  TaskExecuteData,
  TaskRun,
  TaskStatus,
  WaitingFor,
} from './types';

// Firestore storage for plans, tasks, task runs and task events (see ./types for the layout). Every
// per-user function takes the user's uid, so one user can never read or change another's work. The
// cron's queries span users through a collection-group query on `tasks`.
//
// Every status change that matters for "never run twice" happens in a transaction:
//   pending → queued   queueTaskRefs: re-reads each task, so overlapping cron runs queue it once
//   queued → running   claimRun: only for the matching runId
//   running → done …   completeRun: only for the matching runId

const db = () => getAdminDb();
const userDoc = (uid: string) => db().collection('users').doc(uid);
const plansRef = (uid: string) => userDoc(uid).collection('plans');
const tasksRef = (uid: string) => userDoc(uid).collection('tasks');
const runsRef = (uid: string) => userDoc(uid).collection('taskRuns');
const eventsRef = (uid: string) => userDoc(uid).collection('taskEvents');
const artifactsRef = (uid: string) => userDoc(uid).collection('artifacts');
const runStatesRef = (uid: string) => userDoc(uid).collection('taskRunStates');
const draftsRef = (uid: string) => userDoc(uid).collection('drafts');
const researchRef = (uid: string) => userDoc(uid).collection('research');

const ms = (v: unknown): number => (v instanceof Timestamp ? v.toMillis() : 0);
const msOrNull = (v: unknown): number | null => (v instanceof Timestamp ? v.toMillis() : null);
const ts = (v: number) => Timestamp.fromMillis(v);

function repeatFrom(d: DocumentData | undefined | null): RepeatRule | null {
  if (!d) return null;
  return { every: d.every, unit: d.unit, until: msOrNull(d.until), count: d.count ?? null, timeZone: d.timeZone, anchor: ms(d.anchor) };
}

function repeatTo(r: RepeatRule | null) {
  return r ? { ...r, until: r.until === null ? null : ts(r.until), anchor: ts(r.anchor) } : null;
}

function toPlan(doc: DocumentSnapshot<DocumentData>): Plan {
  const d = doc.data() ?? {};
  return {
    id: doc.id,
    campaignId: d.campaignId ?? null,
    goal: d.goal ?? '',
    status: d.status,
    summary: d.summary ?? null,
    error: d.error ?? null,
    timeZone: d.timeZone ?? 'UTC',
    createdAt: ms(d.createdAt),
    updatedAt: ms(d.updatedAt),
  };
}

function toTask(doc: DocumentSnapshot<DocumentData>): Task {
  const d = doc.data() ?? {};
  return {
    id: doc.id,
    planId: d.planId,
    campaignId: d.campaignId ?? null,
    sandboxId: d.sandboxId ?? null,
    // Tasks saved before scheduling existed used `agentId`.
    agentType: d.agentType ?? d.agentId,
    title: d.title ?? '',
    instructions: d.instructions ?? '',
    dependsOn: Array.isArray(d.dependsOn) ? d.dependsOn : [],
    status: d.status,
    scheduledAt: ms(d.scheduledAt) || ms(d.createdAt),
    repeat: repeatFrom(d.repeat),
    nextRunAt: msOrNull(d.nextRunAt),
    runId: d.runId ?? null,
    runCount: d.runCount ?? 0,
    lastRunAt: msOrNull(d.lastRunAt),
    startedAt: msOrNull(d.startedAt),
    currentStep: d.currentStep ?? null,
    waitingFor: d.waitingFor ? { ...d.waitingFor, since: ms(d.waitingFor.since), expiresAt: ms(d.waitingFor.expiresAt) } : null,
    artifactIds: Array.isArray(d.artifactIds) ? d.artifactIds : [],
    draftIds: Array.isArray(d.draftIds) ? d.draftIds : [],
    researchIds: Array.isArray(d.researchIds) ? d.researchIds : [],
    summary: d.summary ?? null,
    output: d.output ?? null,
    error: d.error ?? null,
    feedback: d.feedback ?? null,
    clarifications: Array.isArray(d.clarifications) ? d.clarifications : [],
    notes: Array.isArray(d.notes) ? d.notes : [],
    browsing: d.browsing === 'required' || d.browsing === 'off' ? d.browsing : 'auto',
    order: d.order ?? 0,
    createdAt: ms(d.createdAt),
  };
}

function toRun(doc: DocumentSnapshot<DocumentData>): TaskRun {
  const d = doc.data() ?? {};
  return {
    id: doc.id,
    taskId: d.taskId,
    planId: d.planId,
    campaignId: d.campaignId ?? null,
    agentType: d.agentType ?? null,
    title: d.title ?? '',
    status: d.status,
    scheduledAt: ms(d.scheduledAt),
    startedAt: ms(d.startedAt),
    finishedAt: msOrNull(d.finishedAt),
    summary: d.summary ?? null,
    output: d.output ?? null,
    data: d.data ?? null,
    sources: Array.isArray(d.sources) ? d.sources : [],
    artifactIds: Array.isArray(d.artifactIds) ? d.artifactIds : [],
    draftIds: Array.isArray(d.draftIds) ? d.draftIds : [],
    researchIds: Array.isArray(d.researchIds) ? d.researchIds : [],
    error: d.error ?? null,
  };
}

function toDraft(doc: DocumentSnapshot<DocumentData>): Draft {
  const d = doc.data() ?? {};
  return {
    id: doc.id,
    campaignId: d.campaignId ?? null,
    planId: d.planId ?? null,
    taskId: d.taskId ?? null,
    runId: d.runId ?? null,
    platform: d.platform ?? 'other',
    type: d.type ?? 'post',
    title: d.title ?? '',
    body: d.body ?? '',
    hashtags: Array.isArray(d.hashtags) ? d.hashtags : [],
    imageUrls: Array.isArray(d.imageUrls) ? d.imageUrls : [],
    notes: d.notes ?? null,
    videoProjectId: typeof d.videoProjectId === 'string' ? d.videoProjectId : null,
    status: d.status === 'discarded' ? 'discarded' : 'draft',
    createdAt: ms(d.createdAt),
  };
}

function toResearch(doc: DocumentSnapshot<DocumentData>): ResearchItem {
  const d = doc.data() ?? {};
  return {
    id: doc.id,
    campaignId: d.campaignId ?? null,
    planId: d.planId ?? null,
    taskId: d.taskId ?? null,
    runId: d.runId ?? null,
    title: d.title ?? '',
    summary: d.summary ?? '',
    findings: Array.isArray(d.findings) ? d.findings : [],
    platform: d.platform ?? null,
    sources: Array.isArray(d.sources) ? d.sources : [],
    tags: Array.isArray(d.tags) ? d.tags : [],
    createdAt: ms(d.createdAt),
  };
}

function toArtifact(doc: DocumentSnapshot<DocumentData>): Artifact {
  const d = doc.data() ?? {};
  return {
    id: doc.id,
    campaignId: d.campaignId ?? null,
    planId: d.planId ?? null,
    taskId: d.taskId ?? null,
    runId: d.runId ?? null,
    agentType: d.agentType ?? null,
    type: d.type,
    name: d.name ?? '',
    url: d.url ?? null,
    sandboxPath: d.sandboxPath ?? null,
    mimeType: d.mimeType ?? null,
    metadata: d.metadata ?? {},
    createdAt: ms(d.createdAt),
  };
}

function toEvent(doc: DocumentSnapshot<DocumentData>): TaskEvent {
  const d = doc.data() ?? {};
  return {
    id: doc.id,
    planId: d.planId,
    taskId: d.taskId ?? null,
    type: d.type,
    from: d.from,
    to: d.to ?? null,
    text: d.text ?? '',
    status: d.status ?? null,
    createdAt: ms(d.createdAt),
  };
}

// ---------- plans ----------

/** Saves a new plan and its tasks in one batch, with an "assigned" event per task. */
export async function createPlan(
  uid: string,
  input: {
    campaignId: string | null;
    campaignName: string | null;
    userName: string | null;
    goal: string;
    status: PlanStatus;
    settings: AgentSettings;
    timeZone: string;
    tasks: ValidTaskDraft[];
  },
): Promise<{ plan: Plan; tasks: Task[] }> {
  const batch = db().batch();
  const now = Timestamp.now();
  const planRef = plansRef(uid).doc();
  // Tasks of a plan that waits for approval stay drafts until it is approved.
  const taskStatus: TaskStatus = input.status === 'awaiting_approval' ? 'draft' : 'pending';

  // Tasks reference each other by key in the draft; store real ids instead.
  const idByKey = new Map(input.tasks.map((t) => [t.key, tasksRef(uid).doc().id]));

  batch.set(planRef, {
    campaignId: input.campaignId,
    campaignName: input.campaignName,
    userName: input.userName,
    goal: input.goal,
    status: input.status,
    settings: input.settings,
    timeZone: input.timeZone,
    summary: null,
    summarizing: false,
    error: null,
    createdAt: now,
    updatedAt: now,
  });

  input.tasks.forEach((t, order) => {
    const id = idByKey.get(t.key)!;
    batch.set(tasksRef(uid).doc(id), {
      planId: planRef.id,
      campaignId: input.campaignId,
      sandboxId: null,
      startedAt: null,
      currentStep: null,
      waitingFor: null,
      artifactIds: [],
      draftIds: [],
      researchIds: [],
      summary: null,
      agentType: t.agentType,
      title: t.title,
      instructions: t.instructions,
      dependsOn: t.dependsOn.map((k) => idByKey.get(k)!),
      status: taskStatus,
      scheduledAt: ts(t.scheduledAt),
      repeat: repeatTo(t.repeat),
      nextRunAt: null,
      runId: null,
      dispatchCount: 0,
      runCount: 0,
      queuedAt: null,
      lastRunAt: null,
      output: null,
      error: null,
      feedback: null,
      clarifications: [],
      notes: [],
      browsing: t.browsing,
      order,
      createdAt: now,
    });
    batch.set(eventsRef(uid).doc(), {
      planId: planRef.id,
      taskId: id,
      type: 'assigned',
      from: 'master',
      to: t.agentType,
      text: t.title,
      status: taskStatus,
      createdAt: now,
    });
  });

  await batch.commit();
  const [plan, tasks] = await Promise.all([getPlan(uid, planRef.id), listPlanTasks(uid, planRef.id)]);
  return { plan: plan!, tasks };
}

export async function getPlan(uid: string, planId: string): Promise<Plan | null> {
  const doc = await plansRef(uid).doc(planId).get();
  return doc.exists ? toPlan(doc) : null;
}

export type PlanContext = { settings: AgentSettings; campaignName: string | null; userName: string | null; goal: string; timeZone: string };

/**
 * What the agents need while working on a plan, captured when it was made: the settings chosen
 * then, and names for the prompts. Background runs have no request (and no cookies), so this is
 * read from the plan rather than from the session.
 */
export async function getPlanContext(uid: string, planId: string): Promise<PlanContext> {
  const doc = await plansRef(uid).doc(planId).get();
  return {
    settings: { ...DEFAULT_SETTINGS, ...(doc.get('settings') ?? {}) },
    campaignName: doc.get('campaignName') ?? null,
    userName: doc.get('userName') ?? null,
    goal: doc.get('goal') ?? '',
    timeZone: doc.get('timeZone') ?? 'UTC',
  };
}

/**
 * Moves a plan from one of `from` to `to` atomically. Returns false (and changes nothing) if the
 * plan is in any other state, so two requests can't both act on it.
 */
export async function transitionPlan(uid: string, planId: string, from: readonly PlanStatus[], to: PlanStatus, extra: { error?: string | null } = {}) {
  const ref = plansRef(uid).doc(planId);
  return db().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || !from.includes(doc.get('status'))) return false;
    tx.update(ref, { status: to, ...extra, updatedAt: Timestamp.now() });
    return true;
  });
}

/** A summary claim older than this was abandoned (the worker died) and can be taken over. */
const SUMMARY_CLAIM_MS = 10 * 60_000;

/** Claims the right to write the plan's summary, so it is written only once. */
export async function claimPlanSummary(uid: string, planId: string): Promise<boolean> {
  const ref = plansRef(uid).doc(planId);
  return db().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || doc.get('summary') || doc.get('status') !== 'running') return false;
    if (doc.get('summarizing') && Date.now() - ms(doc.get('summarizingAt')) < SUMMARY_CLAIM_MS) return false;
    tx.update(ref, { summarizing: true, summarizingAt: Timestamp.now(), updatedAt: Timestamp.now() });
    return true;
  });
}

export async function savePlanSummary(uid: string, planId: string, summary: string) {
  await plansRef(uid).doc(planId).update({ summary, summarizing: false, updatedAt: Timestamp.now() });
}

/**
 * The latest plans with their tasks. With `campaignId`, only that campaign's (sorted in memory: no
 * index needed). With `live`, the results come from listeners (lib/firestore-live.ts): for the
 * task board's poll, which would otherwise re-read every task, run and event every few seconds.
 */
export async function listRecentPlans(uid: string, limit = 10, campaignId?: string | null, { live = false } = {}): Promise<PlanWithTasks[]> {
  const docs = (key: string, query: Query) => (live ? liveDocs(`${uid}/${key}`, query) : query.get().then((s) => s.docs));
  const plans = campaignId
    ? (await docs(`plans:${campaignId}`, plansRef(uid).where('campaignId', '==', campaignId)))
        .map(toPlan)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, limit)
    : (await docs(`plans:latest:${limit}`, plansRef(uid).orderBy('createdAt', 'desc').limit(limit))).map(toPlan);
  if (plans.length === 0) return [];

  // `in` queries take up to 30 values; `limit` is capped well below that. Sorted in memory, so
  // no composite indexes are needed.
  const ids = plans.map((p) => p.id);
  const inPlans = ids.join(',');
  const [taskDocs, runDocs, eventDocs, artifactDocs, draftDocs, researchDocs] = await Promise.all([
    docs(`tasks:${inPlans}`, tasksRef(uid).where('planId', 'in', ids)),
    docs(`runs:${inPlans}`, runsRef(uid).where('planId', 'in', ids)),
    docs(`events:${inPlans}`, eventsRef(uid).where('planId', 'in', ids)),
    docs(`artifacts:${inPlans}`, artifactsRef(uid).where('planId', 'in', ids)),
    docs(`drafts:${inPlans}`, draftsRef(uid).where('planId', 'in', ids)),
    docs(`research:${inPlans}`, researchRef(uid).where('planId', 'in', ids)),
  ]);
  const drafts = draftDocs.map(toDraft).filter((d) => d.status !== 'discarded').sort((a, b) => a.createdAt - b.createdAt);
  const research = researchDocs.map(toResearch).sort((a, b) => a.createdAt - b.createdAt);
  const artifacts = artifactDocs.map(toArtifact).sort((a, b) => a.createdAt - b.createdAt);
  const tasks = taskDocs.map(toTask).sort((a, b) => a.order - b.order);
  const runs = runDocs.map(toRun).sort((a, b) => b.startedAt - a.startedAt);
  const events = eventDocs.map(toEvent).sort((a, b) => a.createdAt - b.createdAt);
  return plans.map((p) => ({
    ...p,
    tasks: tasks.filter((t) => t.planId === p.id),
    runs: runs.filter((r) => r.planId === p.id),
    events: events.filter((e) => e.planId === p.id),
    artifacts: artifacts.filter((a) => a.planId === p.id),
    drafts: drafts.filter((d) => d.planId === p.id),
    research: research.filter((r) => r.planId === p.id),
  }));
}

// ---------- tasks ----------

export async function getTask(uid: string, taskId: string): Promise<Task | null> {
  const doc = await tasksRef(uid).doc(taskId).get();
  return doc.exists ? toTask(doc) : null;
}

export async function listPlanTasks(uid: string, planId: string): Promise<Task[]> {
  const snap = await tasksRef(uid).where('planId', '==', planId).get();
  return snap.docs.map(toTask).sort((a, b) => a.order - b.order);
}

type TaskPatch = Partial<Pick<Task, 'status' | 'output' | 'error' | 'feedback' | 'clarifications'>> & {
  scheduledAt?: Timestamp;
  /** Set while a finished task is being redone, so tasks that depend on it wait for the new result. */
  rerunning?: boolean;
};

export async function updateTask(uid: string, taskId: string, patch: TaskPatch) {
  await tasksRef(uid).doc(taskId).update(patch);
}

/** Changes the status of several tasks at once (approving or cancelling a plan, rerunning dependents). */
export async function setTaskStatuses(uid: string, taskIds: string[], status: TaskStatus, extra: TaskPatch = {}) {
  if (taskIds.length === 0) return;
  const batch = db().batch();
  for (const id of taskIds) batch.update(tasksRef(uid).doc(id), { ...extra, status });
  await batch.commit();
}

export { ts as toTimestamp };

// ---------- scheduling ----------

/** The plan's pending tasks, as candidates for queueTaskRefs. */
export async function pendingTaskRefs(uid: string, planId: string): Promise<DocumentReference[]> {
  const snap = await tasksRef(uid).where('planId', '==', planId).where('status', '==', 'pending').get();
  return snap.docs.map((d) => d.ref);
}

/** Firestore's "this query needs an index" error (FAILED_PRECONDITION). */
const needsIndex = (error: unknown) => (error as { code?: number })?.code === 9 && /index/i.test(String((error as Error)?.message));
let warnedIndex = false;

/**
 * Tasks of every user with `status` and scheduledAt <= `before`. Uses the collection-group index
 * on tasks (status, scheduledAt) from firestore.indexes.json. Until that index exists, falls back
 * to one query per user on status alone (indexed automatically), filtering the time in memory:
 * fine for a modest number of users, so scheduling keeps working before the index is created.
 */
async function tasksDueWithStatus(status: 'pending' | 'queued', before: number, limit: number): Promise<QueryDocumentSnapshot[]> {
  try {
    const snap = await db().collectionGroup('tasks').where('status', '==', status).where('scheduledAt', '<=', ts(before)).limit(limit).get();
    return snap.docs;
  } catch (error) {
    if (!needsIndex(error)) throw error;
    if (!warnedIndex) {
      warnedIndex = true;
      console.warn('Firestore index tasks (status, scheduledAt) is missing; using the slower per-user query. Create it from firestore.indexes.json (or the link in the Firestore error) to speed this up.');
    }
    const out: QueryDocumentSnapshot[] = [];
    for (const user of await db().collection('users').listDocuments()) {
      const snap = await user.collection('tasks').where('status', '==', status).get();
      for (const d of snap.docs) {
        if (ms(d.get('scheduledAt')) <= before) out.push(d);
        if (out.length >= limit) return out;
      }
    }
    return out;
  }
}

/** Pending tasks of every user due by `horizon` (overdue ones included). */
export async function findDueTaskRefs(horizon: number, limit: number): Promise<DocumentReference[]> {
  return (await tasksDueWithStatus('pending', horizon, limit)).map((d) => d.ref);
}

/**
 * Queued tasks that should have started by `before` but haven't, for example because sending
 * their event failed. Returned with their existing runId, so re-sending can't start a second run.
 */
export async function findStuckQueued(before: number, limit: number): Promise<TaskExecuteData[]> {
  const docs = await tasksDueWithStatus('queued', before, limit);
  return docs
    .filter((d) => d.get('runId'))
    .map((d) => ({
      uid: d.ref.parent.parent!.id,
      taskId: d.id,
      runId: d.get('runId'),
      agentType: d.get('agentType') ?? d.get('agentId'),
      scheduledAt: ms(d.get('scheduledAt')),
    }));
}

/**
 * Whether a dependency lets its dependents start: it is done, or it is a repeating task between
 * runs that has run at least once. A task being redone (rerunning) holds its dependents back.
 */
const dependencyMet = (s: DocumentSnapshot) => {
  if (!s.exists || s.get('rerunning')) return false;
  if (s.get('status') === 'done') return true;
  return Boolean(s.get('repeat')) && (s.get('runCount') ?? 0) > 0 && s.get('status') !== 'failed';
};

/**
 * Moves the given tasks from pending to queued in one transaction, for those that are due by
 * `horizon` and whose dependencies have run, and returns the task/execute events to send. Each
 * gets a new runId (also the event id), so every run is distinct and can only be started once.
 * Tasks that changed meanwhile, or were queued by an overlapping call, are left alone.
 */
/** Follow-up tasks timed within this long of their plan's creation start when their prerequisites finish. */
const START_WHEN_READY_MS = 30 * 60_000;

export async function queueTaskRefs(refs: DocumentReference[], horizon: number): Promise<TaskExecuteData[]> {
  if (refs.length === 0) return [];
  return db().runTransaction(async (tx) => {
    const snaps = await tx.getAll(...refs);
    const startsWhenReady = (s: DocumentSnapshot) =>
      ((s.get('dependsOn') ?? []) as string[]).length > 0 && !s.get('repeat') && ms(s.get('scheduledAt')) - ms(s.get('createdAt')) <= START_WHEN_READY_MS;
    const due = snaps.filter((s) => s.exists && s.get('status') === 'pending' && (ms(s.get('scheduledAt')) <= horizon || startsWhenReady(s)));

    // Dependencies live in the same user's tasks collection.
    const depRefs = new Map<string, DocumentReference>();
    for (const s of due) {
      for (const id of (s.get('dependsOn') ?? []) as string[]) {
        const ref = s.ref.parent.doc(id);
        depRefs.set(ref.path, ref);
      }
    }
    const depSnaps = depRefs.size ? await tx.getAll(...depRefs.values()) : [];
    const depDone = new Map(depSnaps.map((d) => [d.ref.path, dependencyMet(d)]));

    const now = Timestamp.now();
    const queued: TaskExecuteData[] = [];
    for (const s of due) {
      const deps = (s.get('dependsOn') ?? []) as string[];
      if (!deps.every((id) => depDone.get(s.ref.parent.doc(id).path))) continue;
      const dispatch = (s.get('dispatchCount') ?? 0) + 1;
      const runId = `${s.id}-${dispatch}`;
      // A follow-up task whose time was only spacing after its prerequisites (set within 30
      // minutes of the plan, not repeating) starts as soon as they finish, instead of idling
      // until that time. Times further out are real schedules ("tomorrow at 9") and are kept.
      let scheduledAt = ms(s.get('scheduledAt'));
      const spacingOnly = deps.length > 0 && !s.get('repeat') && scheduledAt > now.toMillis() && scheduledAt - ms(s.get('createdAt')) <= START_WHEN_READY_MS;
      if (spacingOnly) scheduledAt = now.toMillis();
      tx.update(s.ref, { status: 'queued', runId, dispatchCount: dispatch, queuedAt: now, ...(spacingOnly ? { scheduledAt: now } : {}) });
      queued.push({
        uid: s.ref.parent.parent!.id,
        taskId: s.id,
        runId,
        agentType: s.get('agentType') ?? s.get('agentId'),
        scheduledAt,
      });
    }
    return queued;
  });
}

/** Starts a run: queued → running, only for the matching runId. Returns false otherwise. */
export async function claimRun(uid: string, taskId: string, runId: string): Promise<boolean> {
  const ref = tasksRef(uid).doc(taskId);
  return db().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || doc.get('status') !== 'queued' || doc.get('runId') !== runId) return false;
    const now = Timestamp.now();
    tx.update(ref, { status: 'running', error: null, startedAt: now, currentStep: 'Starting', waitingFor: null });
    tx.set(runsRef(uid).doc(runId), {
      taskId,
      planId: doc.get('planId'),
      campaignId: doc.get('campaignId') ?? null,
      agentType: doc.get('agentType') ?? doc.get('agentId') ?? null,
      title: doc.get('title') ?? '',
      status: 'running',
      scheduledAt: doc.get('scheduledAt'),
      startedAt: now,
      finishedAt: null,
      output: null,
      error: null,
    });
    return true;
  });
}

/** True while `runId` is the task's current, running run (checked before slow work). */
export async function isRunActive(uid: string, taskId: string, runId: string): Promise<boolean> {
  const doc = await tasksRef(uid).doc(taskId).get();
  return doc.get('status') === 'running' && doc.get('runId') === runId;
}

export type RunOutcome =
  | {
      kind: 'done';
      output: string;
      summary: string;
      data: unknown;
      sources: Source[];
      artifactIds: string[];
      draftIds: string[];
      researchIds: string[];
    }
  | { kind: 'needs_input'; question: string }
  | { kind: 'failed'; error: string }
  | { kind: 'expired'; error: string };

/** A run is live while it is running, or paused waiting for the user. */
const LIVE_RUN: readonly TaskStatus[] = ['running', 'waiting_for_user'];

/**
 * Records how a run ended, only if it is still the task's running run (a task cancelled meanwhile
 * keeps its status, and its run is marked cancelled). A finished repeating task is rescheduled as
 * pending at its next occurrence. Returns the task's new status, or null if nothing was recorded.
 */
export async function completeRun(uid: string, taskId: string, runId: string, outcome: RunOutcome): Promise<TaskStatus | null> {
  const ref = tasksRef(uid).doc(taskId);
  const runRef = runsRef(uid).doc(runId);
  return db().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const now = Timestamp.now();
    if (!doc.exists || doc.get('runId') !== runId || !LIVE_RUN.includes(doc.get('status'))) {
      if (doc.exists && doc.get('status') === 'cancelled') tx.set(runRef, { status: 'cancelled', finishedAt: now }, { merge: true });
      return null;
    }

    if (outcome.kind === 'needs_input') {
      const clarifications = [...(doc.get('clarifications') ?? []), { question: outcome.question, answer: null, askedAt: Date.now() }];
      tx.update(ref, { status: 'needs_input', runId: null, clarifications, currentStep: null, waitingFor: null });
      tx.set(runRef, { status: 'needs_input', finishedAt: now }, { merge: true });
      return 'needs_input';
    }
    if (outcome.kind === 'failed' || outcome.kind === 'expired') {
      tx.update(ref, { status: outcome.kind, runId: null, error: outcome.error, currentStep: null, waitingFor: null });
      tx.set(runRef, { status: outcome.kind, error: outcome.error, finishedAt: now }, { merge: true });
      return outcome.kind;
    }

    const runCount = (doc.get('runCount') ?? 0) + 1;
    const repeat = repeatFrom(doc.get('repeat'));
    const next = repeat ? nextRunAfter(repeat, ms(doc.get('scheduledAt')), runCount, now.toMillis()) : null;
    const status: TaskStatus = next !== null ? 'pending' : 'done';
    tx.update(ref, {
      status,
      runId: null,
      runCount,
      lastRunAt: now,
      output: outcome.output,
      summary: outcome.summary,
      artifactIds: outcome.artifactIds,
      draftIds: outcome.draftIds,
      researchIds: outcome.researchIds,
      currentStep: null,
      waitingFor: null,
      error: null,
      feedback: null,
      rerunning: false,
      // A repeating task goes back to pending at its next occurrence; the cron picks it up then.
      ...(next !== null ? { scheduledAt: ts(next), nextRunAt: ts(next) } : { nextRunAt: null }),
    });
    // The run record is the task's result, kept for later: summary, full output, structured data,
    // sources, and links to the artifacts, drafts and research it produced.
    tx.set(
      runRef,
      {
        status: 'done',
        summary: outcome.summary,
        output: outcome.output,
        data: outcome.data ?? null,
        sources: outcome.sources,
        artifactIds: outcome.artifactIds,
        draftIds: outcome.draftIds,
        researchIds: outcome.researchIds,
        finishedAt: now,
      },
      { merge: true },
    );
    return status;
  });
}

/**
 * After the executor gave up on a run (retries exhausted): a running run fails; a run that never
 * started goes back to pending so the cron queues it again under a new runId.
 */
export async function abandonRun(uid: string, taskId: string, runId: string, error: string): Promise<'failed' | 'requeued' | null> {
  const ref = tasksRef(uid).doc(taskId);
  return db().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || doc.get('runId') !== runId) return null;
    if (doc.get('status') === 'queued') {
      tx.update(ref, { status: 'pending', runId: null });
      return 'requeued';
    }
    if (!LIVE_RUN.includes(doc.get('status'))) return null;
    tx.update(ref, { status: 'failed', runId: null, error, currentStep: null, waitingFor: null });
    tx.set(runsRef(uid).doc(runId), { status: 'failed', error, finishedAt: Timestamp.now() }, { merge: true });
    return 'failed';
  });
}

// ---------- information added by the user ----------

/** Appends information from the user to a task (and optionally changes how it may browse). */
export async function addTaskNote(uid: string, taskId: string, text: string, browsing?: Task['browsing'] | null): Promise<void> {
  const ref = tasksRef(uid).doc(taskId);
  await db().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists) throw new Error('No task with that id.');
    const notes = [...(doc.get('notes') ?? []), { text, at: Date.now() }];
    tx.update(ref, { notes, ...(browsing ? { browsing } : {}) });
  });
}

/** The task's notes (for a running agent to pick up new ones). */
export async function getTaskNotes(uid: string, taskId: string): Promise<{ notes: Task['notes']; browsing: Task['browsing'] }> {
  const doc = await tasksRef(uid).doc(taskId).get();
  return { notes: Array.isArray(doc.get('notes')) ? doc.get('notes') : [], browsing: doc.get('browsing') ?? 'auto' };
}

/** Whether any other task of the campaign is running right now (so the shared computer stays awake). */
export async function otherTaskRunning(uid: string, campaignId: string, taskId: string): Promise<boolean> {
  const snap = await tasksRef(uid).where('campaignId', '==', campaignId).where('status', '==', 'running').get();
  return snap.docs.some((d) => d.id !== taskId);
}

// ---------- live progress and pausing for the user ----------

/** Records what the agent is doing now (only for the current, running run). */
export async function setCurrentStep(uid: string, taskId: string, runId: string, step: string, sandboxId?: string): Promise<void> {
  const ref = tasksRef(uid).doc(taskId);
  await db().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (doc.get('runId') !== runId || doc.get('status') !== 'running') return;
    tx.update(ref, { currentStep: step, ...(sandboxId ? { sandboxId } : {}) });
  });
}

/** running → waiting_for_user, with what the user needs to do and when the wait expires. */
export async function markWaitingForUser(uid: string, taskId: string, runId: string, waitingFor: WaitingFor): Promise<boolean> {
  const ref = tasksRef(uid).doc(taskId);
  return db().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (doc.get('runId') !== runId || doc.get('status') !== 'running') return false;
    tx.update(ref, {
      status: 'waiting_for_user',
      currentStep: 'Waiting for you',
      waitingFor: { ...waitingFor, since: ts(waitingFor.since), expiresAt: ts(waitingFor.expiresAt) },
    });
    tx.set(runsRef(uid).doc(runId), { status: 'waiting_for_user' }, { merge: true });
    return true;
  });
}

/** waiting_for_user → running, when the user pressed "Done" and the run picks up again. */
export async function resumeFromWaiting(uid: string, taskId: string, runId: string): Promise<boolean> {
  const ref = tasksRef(uid).doc(taskId);
  return db().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (doc.get('runId') !== runId || doc.get('status') !== 'waiting_for_user') return false;
    tx.update(ref, { status: 'running', currentStep: 'Continuing', waitingFor: null });
    tx.set(runsRef(uid).doc(runId), { status: 'running' }, { merge: true });
    return true;
  });
}

// A paused run's RunState holds the whole conversation, screenshots included, so it can be larger
// than one Firestore document (1 MB). It is gzipped and split across chunk documents.
const CHUNK_CHARS = 700_000;

export async function saveRunState(uid: string, taskId: string, runId: string, state: string): Promise<void> {
  const packed = gzipSync(Buffer.from(state, 'utf8')).toString('base64');
  const chunks = Math.ceil(packed.length / CHUNK_CHARS) || 1;
  const ref = runStatesRef(uid).doc(runId);
  const old = await ref.collection('chunks').get();
  const batch = db().batch();
  old.docs.forEach((d) => batch.delete(d.ref));
  for (let i = 0; i < chunks; i++) batch.set(ref.collection('chunks').doc(String(i)), { data: packed.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS) });
  batch.set(ref, { taskId, chunks, bytes: packed.length, createdAt: Timestamp.now() });
  await batch.commit();
}

export async function loadRunState(uid: string, runId: string): Promise<string | null> {
  const ref = runStatesRef(uid).doc(runId);
  const head = await ref.get();
  if (!head.exists) return null;
  const parts = await ref.collection('chunks').get();
  const packed = parts.docs.sort((a, b) => Number(a.id) - Number(b.id)).map((d) => d.get('data') as string).join('');
  return gunzipSync(Buffer.from(packed, 'base64')).toString('utf8');
}

export async function deleteRunState(uid: string, runId: string): Promise<void> {
  const ref = runStatesRef(uid).doc(runId);
  const parts = await ref.collection('chunks').get();
  const batch = db().batch();
  parts.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(ref);
  await batch.commit();
}

// ---------- artifacts ----------

/** Saves a run's artifacts, linked to the campaign and task. Returns their ids. */
export async function saveArtifacts(
  uid: string,
  base: Pick<Artifact, 'campaignId' | 'planId' | 'taskId' | 'runId' | 'agentType'>,
  drafts: ArtifactDraft[],
): Promise<string[]> {
  if (drafts.length === 0) return [];
  const batch = db().batch();
  const now = Timestamp.now();
  const ids = drafts.map((d) => {
    const ref = artifactsRef(uid).doc();
    batch.set(ref, {
      ...base,
      type: d.type,
      name: d.name.slice(0, 200),
      url: d.url,
      sandboxPath: d.sandboxPath,
      mimeType: d.mimeType,
      metadata: d.metadata ?? {},
      createdAt: now,
    });
    return ref.id;
  });
  await batch.commit();
  return ids;
}

export async function getArtifacts(uid: string, ids: string[], { live = false } = {}): Promise<Artifact[]> {
  if (ids.length === 0) return [];
  if (live) {
    // `in` takes up to 30 values; each sorted group of ids gets its own listener.
    const sorted = [...new Set(ids)].sort();
    const groups = Array.from({ length: Math.ceil(sorted.length / 30) }, (_, i) => sorted.slice(i * 30, i * 30 + 30));
    const found = await Promise.all(groups.map((g) => liveDocs(`${uid}/artifacts-by-id:${g.join(',')}`, artifactsRef(uid).where(FieldPath.documentId(), 'in', g))));
    const byId = new Map(found.flat().map((d) => [d.id, d]));
    return ids.flatMap((id) => (byId.has(id) ? [toArtifact(byId.get(id)!)] : []));
  }
  const snaps = await db().getAll(...ids.map((id) => artifactsRef(uid).doc(id)));
  return snaps.filter((s) => s.exists).map(toArtifact);
}

/** Artifacts of a campaign not tied to a task (files saved when it ended), newest first. */
export async function listCampaignArtifacts(uid: string, campaignId: string): Promise<Artifact[]> {
  const snap = await artifactsRef(uid).where('campaignId', '==', campaignId).get();
  return snap.docs.map(toArtifact).sort((a, b) => b.createdAt - a.createdAt);
}

/** A campaign's tasks (all plans), for the live agent status. */
/** Every task of a campaign. With `live`, from a listener (for the agent status poll). */
export async function listCampaignTasks(uid: string, campaignId: string, { live = false } = {}): Promise<Task[]> {
  const query = tasksRef(uid).where('campaignId', '==', campaignId);
  const docs = live ? await liveDocs(`${uid}/campaign-tasks:${campaignId}`, query) : (await query.get()).docs;
  return docs.map(toTask);
}

// ---------- drafts and research ----------

type WorkRef = { campaignId: string | null; planId: string | null; taskId: string | null; runId: string | null; videoProjectId?: string };

/** Saves a draft the Creator Agent wrote. */
export async function saveDraft(uid: string, ref: WorkRef, draft: Pick<Draft, 'platform' | 'type' | 'title' | 'body' | 'hashtags' | 'imageUrls' | 'notes'>): Promise<string> {
  const doc = await draftsRef(uid).add({ ...ref, ...draft, status: 'draft', createdAt: Timestamp.now() });
  return doc.id;
}

/** Replaces a draft's content (the agent revised it in the same run). */
export async function updateDraft(uid: string, id: string, draft: Pick<Draft, 'platform' | 'type' | 'title' | 'body' | 'hashtags' | 'imageUrls' | 'notes'>): Promise<void> {
  await draftsRef(uid).doc(id).update({ ...draft, updatedAt: Timestamp.now() });
}

/** Saves findings the Research Agent gathered. */
export async function saveResearch(uid: string, ref: WorkRef, item: Pick<ResearchItem, 'title' | 'summary' | 'findings' | 'platform' | 'sources' | 'tags'>): Promise<string> {
  const doc = await researchRef(uid).add({ ...ref, ...item, createdAt: Timestamp.now() });
  return doc.id;
}

/** The run's current drafts (all attempts), oldest first. */
export async function listRunDraftIds(uid: string, runId: string): Promise<string[]> {
  const snap = await draftsRef(uid).where('runId', '==', runId).get();
  return snap.docs
    .filter((d) => d.get('status') !== 'discarded')
    .sort((a, b) => ms(a.get('createdAt')) - ms(b.get('createdAt')))
    .map((d) => d.id);
}

/** Drafts from an earlier attempt of the same run (replaced by a revision) are marked discarded. */
export async function discardOtherDrafts(uid: string, runId: string, keep: string[]): Promise<void> {
  const snap = await draftsRef(uid).where('runId', '==', runId).get();
  const stale = snap.docs.filter((d) => !keep.includes(d.id) && d.get('status') !== 'discarded');
  if (stale.length === 0) return;
  const batch = db().batch();
  stale.forEach((d) => batch.update(d.ref, { status: 'discarded' }));
  await batch.commit();
}

export async function getDrafts(uid: string, ids: string[]): Promise<Draft[]> {
  if (ids.length === 0) return [];
  const snaps = await db().getAll(...ids.map((id) => draftsRef(uid).doc(id)));
  return snaps.filter((s) => s.exists).map(toDraft);
}

export async function getResearch(uid: string, ids: string[]): Promise<ResearchItem[]> {
  if (ids.length === 0) return [];
  const snaps = await db().getAll(...ids.map((id) => researchRef(uid).doc(id)));
  return snaps.filter((s) => s.exists).map(toResearch);
}

// ---------- deleting ----------

/**
 * Deletes a plan and everything stored for it: tasks, task runs (results), activity, artifacts,
 * drafts, research and saved run states. Chat messages are kept. Returns how many documents went.
 */
export async function deletePlanCascade(uid: string, planId: string): Promise<number> {
  const byPlan = [tasksRef(uid), runsRef(uid), eventsRef(uid), artifactsRef(uid), draftsRef(uid), researchRef(uid)];
  const snaps = await Promise.all(byPlan.map((ref) => ref.where('planId', '==', planId).get()));
  const refs = snaps.flatMap((snap) => snap.docs.map((d) => d.ref));

  // Saved run states (paused runs) are keyed by run id and have chunk subcollections.
  const runIds = snaps[1].docs.map((d) => d.id);
  await Promise.all(runIds.map((runId) => db().recursiveDelete(runStatesRef(uid).doc(runId))));

  refs.push(plansRef(uid).doc(planId));
  for (let i = 0; i < refs.length; i += 400) {
    const batch = db().batch();
    refs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
  return refs.length;
}

// ---------- events ----------

export async function addEvent(uid: string, event: Omit<TaskEvent, 'id' | 'createdAt'>) {
  await eventsRef(uid).add({ ...event, createdAt: Timestamp.now() });
}

export { Timestamp };
