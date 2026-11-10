'use client';

import type { CSSProperties } from 'react';
import { Popover } from '@base-ui/react/popover';
import { AlertTriangle, Clock, Images, KeyRound, Loader2, Monitor, RotateCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { WorkspaceAgent } from '@/lib/agent-roles';
import { isSpecialistId, type AgentStatus, type CampaignAgentStatus } from '@/lib/orchestration/types';
import { StatusPill } from './plan-board';
import { ArtifactGrid } from './artifact-grid';
import { formatElapsed, useNow } from './use-agent-status';

// An agent's live status card, used as the preview popover in the roster and in the office.
// Everything comes from the campaign's agent status (Firestore), so it is never stale or made up:
//   always            agent, task, current step, elapsed time, computer state, artifact count
//   waiting_for_user  the reason and "Login now"
//   done              a summary and artifact previews
//   failed / expired  the reason and "Retry"

const SANDBOX_LABEL: Record<CampaignAgentStatus['sandbox']['state'], string> = {
  none: 'Not started',
  creating: 'Starting',
  running: 'Running',
  paused: 'Asleep',
  killed: 'Shut down',
};

type Props = {
  agent: WorkspaceAgent;
  status: AgentStatus | null;
  sandbox: CampaignAgentStatus['sandbox'] | null;
  /** Server clock offset, for elapsed times. */
  skew: number;
  /** Status is still loading (first fetch). */
  loading?: boolean;
  onLogin: (status: AgentStatus) => void;
  onRetry: (status: AgentStatus) => void;
  retrying?: boolean;
  className?: string;
  style?: CSSProperties;
};

export function AgentStatusPopover({ agent, status, sandbox, skew, loading, onLogin, onRetry, retrying, className, style }: Props) {
  const { role } = agent;
  const live = isSpecialistId(role.id);
  const s = status?.status ?? 'idle';
  const ticking = s === 'running' || s === 'waiting_for_user';
  const now = useNow(ticking, skew);

  const since = s === 'waiting_for_user' ? status?.waitingFor?.since : status?.startedAt;
  const elapsed = ticking && since ? `${s === 'waiting_for_user' ? 'Waiting' : 'Working'} for ${formatElapsed(now - since)}` : status?.finishedAt ? `Finished ${formatElapsed(now - status.finishedAt)} ago` : null;

  return (
    <div
      className={cn('w-[min(280px,calc(100vw-48px))] rounded-2xl bg-white p-3.5 text-left shadow-[0_18px_40px_-16px_rgba(32,33,42,0.45)] ring-1 ring-[#20212A]/[0.08]', className)}
      style={{ '--accent': role.accent, '--tint': role.tint, ...style } as CSSProperties}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg text-sm" style={{ backgroundColor: role.tint }}>
          {role.emoji}
        </span>
        <p className="min-w-0 flex-1 truncate text-sm font-bold text-[#20212A]">{role.name}</p>
        {live && !loading && (s === 'idle' ? <span className="text-[10px] font-semibold text-[#20212A]/45">Idle</span> : <StatusPill status={s} />)}
      </div>

      {!live ? (
        <p className="mt-2 text-xs text-[#20212A]/55">{role.tagline}. This agent isn&apos;t available yet.</p>
      ) : loading ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-[#20212A]/50">
          <Loader2 className="size-3.5 animate-spin" /> Loading status…
        </p>
      ) : (
        <>
          <p className="mt-2 line-clamp-2 text-xs font-medium text-[#20212A]/80">{status?.task?.title ?? 'No tasks yet. Ask the Master Agent to put this agent to work.'}</p>
          {status?.currentStep && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-[var(--accent)]">
              {s === 'running' && <Loader2 className="size-3 shrink-0 animate-spin" />}
              <span className="truncate">{status.currentStep}</span>
            </p>
          )}

          <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#20212A]/50">
            {elapsed && (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock className="size-3" /> {elapsed}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <Monitor className="size-3" /> Computer: {SANDBOX_LABEL[sandbox?.state ?? 'none']}
              {sandbox?.lockedBy === 'agent' && sandbox.agentType === role.id ? ' (in use)' : sandbox?.lockedBy === 'user' ? ' (you)' : ''}
            </span>
            <span className="inline-flex items-center gap-1">
              <Images className="size-3" /> {status?.artifactCount ?? 0} artifact{status?.artifactCount === 1 ? '' : 's'}
            </span>
          </div>

          {s === 'waiting_for_user' && status && (
            <div className="mt-3 rounded-xl bg-[#FEF3DC] p-2.5">
              <p className="text-xs text-[#7A3E06]">{status.waitingFor?.reason ?? 'The agent needs you on the computer.'}</p>
              <button
                type="button"
                onClick={() => onLogin(status)}
                className="mt-2 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] text-xs font-semibold text-white transition hover:brightness-110 active:scale-[0.98]"
              >
                <KeyRound className="size-3.5" /> Login now
              </button>
            </div>
          )}

          {s === 'done' && (
            <div className="mt-3 space-y-2">
              {status?.summary && <p className="line-clamp-3 text-xs text-[#20212A]/65">{status.summary}</p>}
              {status && status.artifacts.length > 0 && <ArtifactGrid artifacts={status.artifacts} compact />}
            </div>
          )}

          {(s === 'failed' || s === 'expired') && status && (
            <div className="mt-3 rounded-xl bg-[#FFF4F4] p-2.5">
              <p className="flex gap-1.5 text-xs text-[#B42318]">
                <AlertTriangle className="mt-px size-3.5 shrink-0" />
                {status.error ?? (s === 'expired' ? 'It waited too long for you.' : 'Something went wrong.')}
              </p>
              <button
                type="button"
                onClick={() => onRetry(status)}
                disabled={retrying}
                className="mt-2 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-white text-xs font-semibold text-[#20212A] ring-1 ring-[#20212A]/10 transition hover:ring-[var(--accent)] disabled:opacity-50"
              >
                {retrying ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCw className="size-3.5" />} Retry
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * The status card as a popover anchored to an element (a roster card or an office character). It
 * renders in a portal, so the roster's scrolling row and the office's cropped scene don't clip it.
 * It opens with the selection and doesn't take focus; Escape or clicking outside hides it.
 */
export function AnchoredStatusPopover({
  anchor,
  open,
  onDismiss,
  side = 'top',
  ...card
}: Props & { anchor: () => Element | null; open: boolean; onDismiss: () => void; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <Popover.Root open={open} onOpenChange={(next) => !next && onDismiss()} modal={false}>
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} side={side} sideOffset={10} collisionPadding={12} className="z-40">
          <Popover.Popup
            initialFocus={false}
            finalFocus={false}
            className="origin-[var(--transform-origin)] outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0"
          >
            <AgentStatusPopover {...card} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
