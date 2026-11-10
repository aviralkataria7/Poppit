'use client';

import type { CSSProperties } from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MASTER_AGENT, type WorkspaceAgent } from '@/lib/agent-roles';
import type { PlanWithTasks } from '@/lib/orchestration/types';
import { AgentAvatar } from './agent-panel';
import { focusPlan } from './use-plans';
import { formatWhen, nextScheduled, planProgress } from './plan-board';

// The Master Agent's highlighted card. On the AI Agent page it leads the team roster (and acts as
// its selector); on the Overview page it opens the Master Agent chat. Shows what the team is
// doing right now.

type Props = {
  plans: PlanWithTasks[] | null;
  team: WorkspaceAgent[];
  selected?: boolean;
  onOpen: () => void;
  variant: 'roster' | 'overview';
};

export function MasterAgentCard({ plans, team, selected = false, onOpen, variant }: Props) {
  const { role } = MASTER_AGENT;
  const plan = focusPlan(plans);
  const progress = plan ? planProgress(plan) : null;
  const working = plan?.tasks.some((t) => t.status === 'running' || t.status === 'queued') ?? false;
  const next = plan && !working ? nextScheduled(plan) : null;
  const nextRole = next ? team.find((a) => a.role.id === next.agentType)?.role : undefined;

  const status = !plan
    ? 'Ready for your next request'
    : plan.status === 'awaiting_approval'
      ? 'A plan is waiting for your approval'
      : plan.status === 'needs_input'
        ? 'An agent needs your answer'
        : next
          ? `Next: ${nextRole?.name ?? 'An agent'} · ${formatWhen(next.scheduledAt)}`
          : `Working on "${plan.goal}"`;
  const attention = plan?.status === 'awaiting_approval' || plan?.status === 'needs_input';

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={variant === 'roster' ? selected : undefined}
      className={cn(
        'group relative w-full overflow-hidden rounded-3xl p-4 text-left outline-none transition duration-300 sm:p-5',
        'bg-gradient-to-br from-[var(--tint)] via-white to-white ring-1 focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2',
        selected ? 'shadow-[0_18px_36px_-20px_var(--accent)] ring-2 ring-[var(--accent)]' : 'ring-[var(--accent)]/25 hover:-translate-y-0.5 hover:shadow-[0_18px_36px_-24px_var(--accent)]',
      )}
      style={{ '--accent': role.accent, '--tint': role.tint } as CSSProperties}
    >
      {/* Soft glow in the corner, purely decorative. */}
      <span aria-hidden className="pointer-events-none absolute -right-10 -top-10 size-36 rounded-full bg-[var(--accent)]/10 blur-2xl" />

      <span className="relative flex items-center gap-4">
        <AgentAvatar agent={MASTER_AGENT} size={variant === 'roster' ? 72 : 60} className={cn('transition-transform duration-300', !selected && 'group-hover:scale-105')} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-base font-bold tracking-tight text-[#20212A] sm:text-lg">{role.name}</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
              <Sparkles className="size-3" /> Lead
            </span>
          </span>
          <span className="mt-0.5 block text-sm text-[#20212A]/55">{role.tagline}</span>
        </span>
        <span className="hidden shrink-0 items-center gap-1 text-sm font-semibold text-[var(--accent)] sm:inline-flex">
          {variant === 'overview' ? 'Chat' : selected ? 'Selected' : 'Open'}
          <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
        </span>
      </span>

      <span className="relative mt-4 flex items-center gap-3">
        <span className="flex -space-x-2" aria-hidden>
          {team.slice(0, 4).map((a) => (
            <AgentAvatar key={a.id} agent={a} size={28} className="ring-2 ring-white" />
          ))}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-xs font-medium', attention ? 'text-[#B45309]' : 'text-[#20212A]/60')}>
            {attention && <span className="mr-1.5 inline-block size-1.5 animate-pulse rounded-full bg-[#B45309] align-middle" />}
            {status}
          </span>
          {progress && plan?.status === 'running' && (
            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-[#20212A]/[0.06]">
              <span className="block h-full rounded-full bg-[var(--accent)] transition-all duration-500" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
            </span>
          )}
        </span>
        {progress && plan?.status === 'running' && (
          <span className="shrink-0 text-xs font-semibold text-[#20212A]/50">
            {progress.done}/{progress.total}
          </span>
        )}
      </span>
    </button>
  );
}
