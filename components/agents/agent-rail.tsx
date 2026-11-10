'use client';

import type { CSSProperties } from 'react';
import { Tooltip } from '@base-ui/react/tooltip';
import { cn } from '@/lib/utils';
import { MASTER_AGENT, type WorkspaceAgent } from '@/lib/agent-roles';
import type { AgentStatus } from '@/lib/orchestration/types';
import { AgentAvatar } from './agent-panel';
import { statusLabel } from './status-label';

// The AI Agent page's team bar: a slim vertical column of agent icons (a horizontal row on small
// screens). The Master Agent sits on top, highlighted. Each icon shows a live status dot; hovering
// shows the agent's name and status; clicking opens that agent's chat beside it.

type Props = {
  agents: WorkspaceAgent[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  statusOf: (agent: WorkspaceAgent) => AgentStatus | null;
  working: number;
};

export function AgentRail({ agents, selectedId, onSelect, statusOf, working }: Props) {
  return (
    <Tooltip.Provider>
      <nav
        aria-label="AI agents"
        className="flex shrink-0 items-center gap-2 overflow-x-auto rounded-[28px] bg-white p-2 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04] lg:w-[76px] lg:flex-col lg:overflow-x-visible lg:overflow-y-auto lg:py-3"
      >
        <RailItem agent={MASTER_AGENT} label="Master Agent · Plans and assigns work" selected={selectedId === MASTER_AGENT.id} onSelect={onSelect} lead />
        <span aria-hidden className="h-8 w-px shrink-0 bg-[#20212A]/10 lg:h-px lg:w-8" />
        {agents.map((agent) => {
          const status = statusOf(agent);
          return <RailItem key={agent.id} agent={agent} status={status} label={`${agent.role.name} · ${statusLabel(status).text}`} selected={selectedId === agent.id} onSelect={onSelect} />;
        })}
        <span
          className={cn(
            'ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold lg:ml-0 lg:mt-auto',
            working ? 'bg-[#E8F0FD] text-[#2F6FDB]' : 'bg-[#20212A]/[0.05] text-[#20212A]/45',
          )}
          title={working ? `${working} agent${working === 1 ? '' : 's'} working` : 'All agents idle'}
        >
          {working ? `${working} on` : 'idle'}
        </span>
      </nav>
    </Tooltip.Provider>
  );
}

function RailItem({
  agent,
  status = null,
  label,
  selected,
  onSelect,
  lead = false,
}: {
  agent: WorkspaceAgent;
  status?: AgentStatus | null;
  label: string;
  selected: boolean;
  onSelect: (id: string) => void;
  lead?: boolean;
}) {
  const { role } = agent;
  const dot = status ? statusLabel(status) : null;
  const button = (
    <button
      type="button"
      onClick={() => onSelect(agent.id)}
      aria-pressed={selected}
      aria-label={label}
      className={cn(
        'relative flex shrink-0 items-center justify-center rounded-2xl p-1 outline-none transition duration-200',
        'focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
        selected ? 'bg-[var(--tint)] ring-2 ring-[var(--accent)]' : 'hover:bg-[#F4F2F9]',
        lead && !selected && 'bg-gradient-to-br from-[var(--tint)] to-white ring-1 ring-[var(--accent)]/30',
      )}
      style={{ '--accent': role.accent, '--tint': role.tint } as CSSProperties}
    >
      <AgentAvatar agent={agent} size={lead ? 48 : 42} />
      {dot && status?.status !== 'idle' && (
        <span aria-hidden className={cn('absolute right-0.5 top-0.5 size-2.5 rounded-full ring-2 ring-white', dot.dot)} />
      )}
      {/* The selected agent's marker, on the side facing its chat. */}
      {selected && <span aria-hidden className="absolute -bottom-2 left-1/2 h-1 w-5 -translate-x-1/2 rounded-full bg-[var(--accent)] lg:-right-2 lg:bottom-auto lg:left-auto lg:top-1/2 lg:h-5 lg:w-1 lg:-translate-x-0 lg:-translate-y-1/2" />}
    </button>
  );

  return (
    <Tooltip.Root>
      <Tooltip.Trigger delay={100} render={button} />
      <Tooltip.Portal>
        <Tooltip.Positioner side="right" sideOffset={12} className="z-50">
          <Tooltip.Popup className="origin-[var(--transform-origin)] rounded-lg bg-[#20212A] px-2.5 py-1.5 text-xs font-medium text-white shadow-lg transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
            {label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
