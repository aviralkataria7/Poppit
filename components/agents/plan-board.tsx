'use client';

import { useState } from 'react';
import { AlertDialog } from '@base-ui/react/alert-dialog';
import { CalendarClock, ChevronDown, ClipboardList, KeyRound, Loader2, MessageCircle, Repeat, RotateCw, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AGENT_ROLES, MASTER_ROLE } from '@/lib/agent-roles';
import { hasRun, type Artifact, type Draft, type ResearchItem, type PlanStatus, type PlanWithTasks, type Task, type TaskEvent, type TaskRun, type TaskStatus } from '@/lib/orchestration/types';
import { describeRepeat } from '@/lib/orchestration/repeat';
import { FormattedText } from './formatted-text';
import { ArtifactGrid } from './artifact-grid';
import { useTaskActions } from './task-actions';
import type { PlanActionType } from './use-plans';

// The Master Agent's task board: each plan with its tasks, who they're assigned to, what they wait
// on, when they run (and repeat), their status, output, past runs and the conversation between the
// agents. TaskRow is also used in a
// specialist's History tab to list the tasks it was given.

const STATUS: Record<TaskStatus | PlanStatus, { label: string; className: string }> = {
  draft: { label: 'Not started', className: 'bg-[#20212A]/[0.06] text-[#20212A]/50' },
  pending: { label: 'Scheduled', className: 'bg-[#F1EAFE] text-[#7C3AED]' },
  queued: { label: 'Up next', className: 'bg-[#E8F0FD] text-[#2F6FDB]' },
  running: { label: 'Working', className: 'bg-[#E8F0FD] text-[#2F6FDB]' },
  needs_input: { label: 'Needs you', className: 'bg-[#FEF3DC] text-[#B45309]' },
  awaiting_approval: { label: 'Awaiting approval', className: 'bg-[#FEF3DC] text-[#B45309]' },
  done: { label: 'Done', className: 'bg-[#E3F6EE] text-[#0F8A5F]' },
  completed: { label: 'Completed', className: 'bg-[#E3F6EE] text-[#0F8A5F]' },
  failed: { label: 'Failed', className: 'bg-[#FFF4F4] text-[#B42318]' },
  cancelled: { label: 'Cancelled', className: 'bg-[#20212A]/[0.06] text-[#20212A]/45' },
  waiting_for_user: { label: 'Needs you', className: 'bg-[#FEF3DC] text-[#B45309]' },
  expired: { label: 'Expired', className: 'bg-[#20212A]/[0.06] text-[#20212A]/55' },
};

export function StatusPill({ status }: { status: TaskStatus | PlanStatus }) {
  const s = STATUS[status] ?? STATUS.pending;
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold', s.className)}>
      {status === 'running' && <Loader2 className="size-3 animate-spin" />}
      {s.label}
    </span>
  );
}

const roleFor = (id: string) => (id === MASTER_ROLE.id ? MASTER_ROLE : AGENT_ROLES.find((r) => r.id === id));
const nameFor = (id: string) => (id === 'user' ? 'You' : (roleFor(id)?.name ?? 'System'));

/** Tasks that have produced work (repeating tasks count once they've run), out of all live tasks. */
export function planProgress(plan: PlanWithTasks) {
  const counted = plan.tasks.filter((t) => t.status !== 'cancelled');
  return { done: counted.filter(hasRun).length, total: counted.length };
}

/** "Today 3:00 PM", "Tomorrow 9:00 AM" or "Thu, Nov 12, 9:00 AM". */
export function formatWhen(ms: number): string {
  const date = new Date(ms);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  if (days === -1) return `Yesterday ${time}`;
  return date.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** The plan's soonest task still waiting to run. */
export function nextScheduled(plan: PlanWithTasks): Task | null {
  return plan.tasks.filter((t) => t.status === 'pending' || t.status === 'queued').sort((a, b) => a.scheduledAt - b.scheduledAt)[0] ?? null;
}

type BoardProps = {
  plans: PlanWithTasks[] | null;
  failed: boolean;
  /** Plan id with an action in flight. */
  busyPlanId: string | null;
  onAction: (planId: string, action: PlanActionType) => void;
  onOpenChat: () => void;
};

export function PlanBoard({ plans, failed, busyPlanId, onAction, onOpenChat }: BoardProps) {
  if (!plans) {
    return failed ? (
      <p className="py-12 text-center text-sm text-[#20212A]/50">Couldn&apos;t load tasks. They&apos;ll appear here once the connection is back.</p>
    ) : (
      <p className="flex items-center justify-center gap-2 py-12 text-sm text-[#20212A]/50">
        <Loader2 className="size-4 animate-spin text-[var(--accent)]" /> Loading tasks…
      </p>
    );
  }

  if (plans.length === 0) {
    return (
      <div className="flex flex-col items-center rounded-3xl border border-dashed border-[#20212A]/10 bg-gradient-to-b from-[#FAF9FD] to-white px-6 py-12 text-center">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-[var(--tint)] text-[var(--accent)]">
          <ClipboardList className="size-5" />
        </span>
        <p className="mt-4 font-semibold text-[#20212A]">No tasks yet</p>
        <p className="mt-1 max-w-xs text-sm text-[#20212A]/50">Tell the Master Agent what you need. It plans the work and assigns it to your team.</p>
        <button
          type="button"
          onClick={onOpenChat}
          className="mt-5 inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98]"
        >
          <MessageCircle className="size-4" /> Start a chat
        </button>
      </div>
    );
  }

  return (
    <div className="max-h-[520px] space-y-3 overflow-y-auto pr-0.5">
      {plans.map((plan) => (
        <PlanCard key={plan.id} plan={plan} busy={busyPlanId === plan.id} onAction={onAction} onOpenChat={onOpenChat} />
      ))}
    </div>
  );
}

function PlanCard({ plan, busy, onAction, onOpenChat }: { plan: PlanWithTasks; busy: boolean; onAction: BoardProps['onAction']; onOpenChat: () => void }) {
  const { done, total } = planProgress(plan);
  const active = plan.status === 'running' || plan.status === 'needs_input' || plan.status === 'awaiting_approval';
  const titleOf = (id: string) => plan.tasks.find((t) => t.id === id)?.title ?? 'an earlier task';

  return (
    <section className="rounded-2xl bg-[#FAF9FD] p-3.5 ring-1 ring-[#20212A]/[0.04]">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-snug text-[#20212A]">{plan.goal}</p>
          <p className="mt-0.5 text-xs text-[#20212A]/45">
            {new Date(plan.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {done}/{total} tasks done
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <StatusPill status={plan.status} />
          {/* Finished, failed, cancelled or never-approved plans can be deleted to free up space. */}
          {(plan.status === 'completed' || plan.status === 'failed' || plan.status === 'cancelled' || plan.status === 'awaiting_approval') && (
            <DeletePlanButton goal={plan.goal} busy={busy} onConfirm={() => onAction(plan.id, 'delete')} />
          )}
        </div>
      </div>

      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[#20212A]/[0.06]" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Plan progress">
        <div className="h-full rounded-full bg-[var(--accent)] transition-all duration-500" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>

      {plan.status === 'failed' && plan.error && (
        <p className="mt-2.5 rounded-xl bg-[#FFF4F4] px-3 py-2 text-xs text-[#B42318]">
          {plan.error} Ask the Master Agent to retry.
        </p>
      )}

      <ul className="mt-3 space-y-1.5">
        {plan.tasks.map((task) => (
          <li key={task.id}>
            <TaskRow
              task={task}
              events={plan.events.filter((e) => e.taskId === task.id)}
              runs={plan.runs.filter((r) => r.taskId === task.id)}
              artifacts={plan.artifacts.filter((a) => task.artifactIds.includes(a.id))}
              drafts={plan.drafts.filter((d) => task.draftIds.includes(d.id))}
              research={plan.research.filter((r) => task.researchIds.includes(r.id))}
              after={task.dependsOn.map(titleOf)}
              onOpenChat={onOpenChat}
            />
          </li>
        ))}
      </ul>

      {active && (
        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => onAction(plan.id, 'cancel')}
            className="inline-flex h-9 items-center rounded-xl border border-[#20212A]/10 bg-white px-3.5 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA] disabled:opacity-40"
          >
            Cancel plan
          </button>
          {plan.status === 'awaiting_approval' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onAction(plan.id, 'approve')}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
            >
              {busy && <Loader2 className="size-4 animate-spin" />} Approve &amp; start
            </button>
          )}
        </div>
      )}
    </section>
  );
}

const EVENT_LABEL: Partial<Record<TaskEvent['type'], string>> = {
  assigned: 'assigned',
  question: 'asked',
  answer: 'answered',
  escalated: 'asked you',
  update: 'update',
  review: 'review',
  info: 'added info for',
};

export function TaskRow({
  task,
  events,
  runs = [],
  artifacts = [],
  drafts = [],
  research = [],
  after = [],
  onOpenChat,
}: {
  task: Task;
  events: TaskEvent[];
  runs?: TaskRun[];
  artifacts?: Artifact[];
  drafts?: Draft[];
  research?: ResearchItem[];
  after?: string[];
  onOpenChat?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const actions = useTaskActions();
  const role = roleFor(task.agentType);
  const waiting = task.status === 'needs_input' ? task.clarifications.findLast((c) => c.answer === null) : undefined;
  // Agent-to-agent conversation worth showing; status changes are reflected by the pill.
  const talk = events.filter((e) => e.type in EVENT_LABEL && e.type !== 'assigned');
  // Past runs are worth listing for repeating tasks; a one-off task's run is its output.
  const history = task.repeat ? runs.filter((r) => r.status !== 'running') : [];
  // Sources of the latest finished run.
  const sources = runs.find((r) => r.status === 'done')?.sources ?? [];
  const expandable = Boolean(task.output || talk.length || task.error || history.length || artifacts.length || drafts.length || research.length);
  const waitingToRun = task.status === 'draft' || task.status === 'pending' || task.status === 'queued';
  const schedule = waitingToRun
    ? `${task.runCount > 0 ? 'Next run' : 'Runs'} ${formatWhen(task.scheduledAt)}`
    : task.lastRunAt
      ? `Ran ${formatWhen(task.lastRunAt)}`
      : null;

  return (
    <div className="rounded-xl bg-white ring-1 ring-[#20212A]/[0.05]">
      <button
        type="button"
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2.5 p-2.5 text-left disabled:cursor-default"
      >
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg text-sm" style={{ backgroundColor: role?.tint }}>
          {role?.emoji}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-[#20212A]">{task.title}</span>
          <span className="block truncate text-[11px] text-[#20212A]/45">
            {role?.name}
            {after.length ? ` · after ${after.join(', ')}` : ''}
          </span>
          {(schedule || task.repeat) && (
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-[11px] text-[#20212A]/45">
              {schedule && (
                <span className="inline-flex items-center gap-1">
                  <CalendarClock className="size-3" /> {schedule}
                </span>
              )}
              {task.repeat && (
                <span className="inline-flex items-center gap-1">
                  <Repeat className="size-3" /> {describeRepeat(task.repeat)}
                  {task.runCount > 0 ? ` · ${task.runCount} done` : ''}
                </span>
              )}
            </span>
          )}
        </span>
        <StatusPill status={task.status} />
        {expandable && <ChevronDown className={cn('size-4 shrink-0 text-[#20212A]/35 transition-transform', open && 'rotate-180')} />}
      </button>

      {waiting && (
        <div className="mx-2.5 mb-2.5 rounded-lg bg-[#FEF3DC] px-3 py-2 text-xs text-[#7A3E06]">
          <span className="font-semibold">Waiting for your answer:</span> {waiting.question}
          {onOpenChat && (
            <button type="button" onClick={onOpenChat} className="ml-1 font-semibold underline-offset-2 hover:underline">
              Reply in chat
            </button>
          )}
        </div>
      )}

      {task.status === 'queued' && process.env.NODE_ENV !== 'production' && Date.now() - task.scheduledAt > 2 * 60_000 && (
        <p className="mx-2.5 -mt-1 mb-2.5 rounded-lg bg-[#FEF3DC] px-3 py-2 text-[11px] text-[#7A3E06]">
          Still waiting for the agent worker to pick this up. In development, run <code className="font-semibold">npm run dev</code>: it starts the web app, the Inngest dev server and the worker together.
        </p>
      )}

      {task.status === 'running' && task.currentStep && (
        <p className="mx-2.5 -mt-1 mb-2.5 flex items-center gap-1.5 text-[11px] text-[var(--accent)]">
          <Loader2 className="size-3 shrink-0 animate-spin" />
          <span className="truncate">{task.currentStep}</span>
        </p>
      )}

      {task.status === 'waiting_for_user' && (
        <div className="mx-2.5 mb-2.5 flex flex-wrap items-center gap-2 rounded-lg bg-[#FEF3DC] px-3 py-2 text-xs text-[#7A3E06]">
          <span className="min-w-0 flex-1">
            <span className="font-semibold">Needs you on the computer:</span> {task.waitingFor?.reason ?? 'The agent needs your help.'}
          </span>
          {actions && (
            <button
              type="button"
              onClick={() => actions.login({ taskId: task.id, agentName: role?.name ?? 'Agent', reason: task.waitingFor?.reason ?? '', accent: role?.accent ?? '#20212A' })}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-white transition hover:brightness-110"
              style={{ backgroundColor: role?.accent }}
            >
              <KeyRound className="size-3.5" /> Login now
            </button>
          )}
        </div>
      )}

      {(task.status === 'failed' || task.status === 'expired') && (
        <div className="mx-2.5 mb-2.5 flex flex-wrap items-center gap-2 rounded-lg bg-[#FFF4F4] px-3 py-2 text-xs text-[#B42318]">
          <span className="min-w-0 flex-1">{task.error ?? 'Something went wrong.'}</span>
          {actions && (
            <button
              type="button"
              disabled={actions.retrying === task.id}
              onClick={() => actions.retry(task.id)}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-white px-2.5 text-xs font-semibold text-[#20212A] ring-1 ring-[#20212A]/10 transition hover:ring-[#20212A]/25 disabled:opacity-50"
            >
              {actions.retrying === task.id ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCw className="size-3.5" />} Retry
            </button>
          )}
        </div>
      )}

      {open && (
        <div className="space-y-3 border-t border-[#20212A]/[0.05] p-3 animate-in fade-in duration-200">
          {talk.length > 0 && (
            <ol className="space-y-1.5">
              {talk.map((e) => (
                <li key={e.id} className="text-xs leading-relaxed text-[#20212A]/70">
                  <span className="font-semibold text-[#20212A]">{nameFor(e.from)}</span>
                  <span className="text-[#20212A]/40"> {EVENT_LABEL[e.type]}{e.to && e.type !== 'update' && e.type !== 'review' ? ` ${nameFor(e.to)}` : ''}: </span>
                  {e.type === 'response' ? 'delivered the work' : e.text}
                </li>
              ))}
            </ol>
          )}
          {task.output && (
            <div className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-[#FAF9FD] p-3 text-sm leading-relaxed text-[#20212A]">
              {history.length > 0 && <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#20212A]/40">Latest run</p>}
              <FormattedText text={task.output} />
            </div>
          )}
          {artifacts.length > 0 && <ArtifactGrid artifacts={artifacts} />}
          {drafts.length > 0 && <DraftList drafts={drafts} />}
          {research.length > 0 && <ResearchList items={research} />}
          {sources.length > 0 && research.length === 0 && <SourceList sources={sources} />}
          {history.length > 0 && <RunHistory runs={history} />}
        </div>
      )}
    </div>
  );
}

const RUN_STATUS: Record<TaskRun['status'], string> = {
  running: 'Working',
  done: 'Done',
  failed: 'Failed',
  needs_input: 'Needed your input',
  waiting_for_user: 'Waiting for you',
  expired: 'Expired',
  cancelled: 'Cancelled',
};

/** Past runs of a repeating task, newest first; each one's output can be opened. */
function RunHistory({ runs }: { runs: TaskRun[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#20212A]/40">Runs</p>
      <ol className="space-y-1">
        {runs.slice(0, 10).map((run) => (
          <li key={run.id} className="rounded-lg bg-[#FAF9FD] text-xs">
            <button
              type="button"
              disabled={!run.output}
              onClick={() => setOpenId((id) => (id === run.id ? null : run.id))}
              className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left disabled:cursor-default"
            >
              <span className="text-[#20212A]/70">{formatWhen(run.finishedAt ?? run.startedAt)}</span>
              <span className={cn('font-semibold', run.status === 'failed' ? 'text-[#B42318]' : 'text-[#20212A]/50')}>{RUN_STATUS[run.status]}</span>
            </button>
            {openId === run.id && run.output && (
              <div className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words border-t border-[#20212A]/[0.05] px-2.5 py-2 text-[13px] leading-relaxed text-[#20212A]">
                <FormattedText text={run.output} />
              </div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

const sectionLabel = 'mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#20212A]/40';

/** Drafts the Creator saved for this task: platform, text, hashtags and images. */
function DraftList({ drafts }: { drafts: Draft[] }) {
  return (
    <div>
      <p className={sectionLabel}>Drafts saved ({drafts.length})</p>
      <ul className="space-y-2">
        {drafts.map((d) => (
          <li key={d.id} className="rounded-lg bg-[#FAF9FD] p-2.5 ring-1 ring-[#20212A]/[0.05]">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-[#20212A]">
              <span className="rounded bg-white px-1.5 py-0.5 text-[10px] uppercase text-[#20212A]/55 ring-1 ring-[#20212A]/10">{d.platform}</span>
              <span className="truncate">{d.title}</span>
            </p>
            <p className="mt-1.5 line-clamp-6 whitespace-pre-wrap text-xs leading-relaxed text-[#20212A]/75">{d.body}</p>
            {d.hashtags.length > 0 && <p className="mt-1 text-[11px] text-[#2F6FDB]">{d.hashtags.join(' ')}</p>}
            {d.imageUrls.length > 0 && (
              <div className="mt-2 flex gap-1.5">
                {d.imageUrls.slice(0, 4).map((url) => (
                  <a key={url} href={url} target="_blank" rel="noreferrer" className="block size-14 overflow-hidden rounded-md ring-1 ring-[#20212A]/10">
                    {/* eslint-disable-next-line @next/next/no-img-element -- ImageKit URL */}
                    <img src={url.includes('imagekit.io') ? `${url}${url.includes('?') ? '&' : '?'}tr=w-160` : url} alt="" className="size-full object-cover" loading="lazy" />
                  </a>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Research the agent saved for this task, with its sources. */
function ResearchList({ items }: { items: ResearchItem[] }) {
  return (
    <div>
      <p className={sectionLabel}>Research saved ({items.length})</p>
      <ul className="space-y-2">
        {items.map((r) => (
          <li key={r.id} className="rounded-lg bg-[#FAF9FD] p-2.5 text-xs ring-1 ring-[#20212A]/[0.05]">
            <p className="font-semibold text-[#20212A]">{r.title}</p>
            <p className="mt-1 text-[#20212A]/70">{r.summary}</p>
            {r.findings.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[#20212A]/70">
                {r.findings.slice(0, 6).map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            )}
            {r.sources.length > 0 && <SourceList sources={r.sources} compact />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SourceList({ sources, compact = false }: { sources: { url: string; title: string | null }[]; compact?: boolean }) {
  return (
    <div className={compact ? 'mt-1.5' : ''}>
      {!compact && <p className={sectionLabel}>Sources</p>}
      <ul className="space-y-0.5">
        {sources.slice(0, 10).map((src) => (
          <li key={src.url} className="truncate text-[11px]">
            <a href={src.url} target="_blank" rel="noreferrer" className="text-[#2F6FDB] hover:underline">
              {src.title || src.url}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Deletes a plan and everything saved for it, after confirmation. */
function DeletePlanButton({ goal, busy, onConfirm }: { goal: string; busy: boolean; onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Trigger
        disabled={busy}
        aria-label="Delete this plan"
        title="Delete this plan"
        className="flex size-7 items-center justify-center rounded-lg text-[#20212A]/35 transition hover:bg-[#FFF4F4] hover:text-[#B42318] disabled:opacity-40"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-[#14151B]/50 backdrop-blur-sm transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <AlertDialog.Popup className="fixed left-1/2 top-1/2 z-50 w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-white p-6 shadow-2xl outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
          <AlertDialog.Title className="text-lg font-bold text-[#20212A]">Delete this plan?</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-[#20212A]/60">
            “{goal}” and everything saved for it (tasks, results, drafts, research, images’ records and activity) will be removed for good. Chat messages stay.
          </AlertDialog.Description>
          <div className="mt-6 flex justify-end gap-2">
            <AlertDialog.Close className="inline-flex h-10 items-center rounded-xl border border-[#20212A]/10 bg-white px-4 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA]">
              Keep it
            </AlertDialog.Close>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
              className="inline-flex h-10 items-center rounded-xl bg-[#B42318] px-4 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98]"
            >
              Delete
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
