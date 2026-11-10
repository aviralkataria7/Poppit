'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { MousePointerClick } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Office } from '@/lib/offices';
import type { OfficeScene } from '@/lib/office-scene';
import { OfficeCard } from '@/components/overview/office-card';
import { MASTER_AGENT, type WorkspaceAgent } from '@/lib/agent-roles';
import type { AgentStatus, PlanWithTasks } from '@/lib/orchestration/types';
import { AgentAvatar, AgentPanel, DEFAULT_SETTINGS, type AgentSettings } from './agent-panel';
import { EMPTY_CHAT, useAgentChats } from './use-agent-chats';
import { MasterAgentCard } from './master-agent-card';
import { usePlans } from './use-plans';
import { isWorking, useAgentStatus } from './use-agent-status';
import { AnchoredStatusPopover } from './agent-status-popover';
import { LoginSession, type LoginRequest } from './computer-view';
import { TaskActionsContext, type TaskActions } from './task-actions';
import { statusLabel } from './status-label';

// The two-column layout shared by the Overview and AI Agent pages: the left column, and the live
// office on the right. One selection drives both sides — clicking a character in the office (or a
// card in the roster) opens that agent's panel on the left.
//
// Agent status (task, current step, computer, artifacts) comes live from Firestore through
// useAgentStatus, and every status display reads it: roster cards and popovers, the office badge
// and popover, and the Computer tab. "Login now" and "Retry" are provided to all of them through
// TaskActionsContext.
//
// The Master Agent leads the team. It has no desk in the office, so it is selected from its own
// highlighted card (selection id "master"); the user asks it for work, and it assigns tasks to the
// specialists.
//
//   AI Agent page:  <AgentWorkspace … />                       Master card + roster + panel
//   Overview page:  <AgentWorkspace roster={false} …>{cards}</AgentWorkspace>
//                   shows the Master card and `children` until an agent is picked, then the panel
//                   with a back button.

const card = 'rounded-[28px] bg-white shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04]';
const enter = 'animate-in fade-in slide-in-from-bottom-3 duration-500';

type Props = {
  /** The campaign whose agents, tasks and computer are shown. */
  campaignId: string;
  agents: WorkspaceAgent[];
  office?: Office;
  scene: OfficeScene | null;
  initialAgentId: string | null;
  /** Show the row of agent cards above the panel (AI Agent page). */
  roster?: boolean;
  /** Left column while no agent is selected. When given, the panel gets a back button to return here. */
  children?: ReactNode;
  closeLabel?: string;
};

export function AgentWorkspace({ campaignId, agents, office, scene, initialAgentId, roster = true, children, closeLabel }: Props) {
  const everyone = useMemo(() => [MASTER_AGENT, ...agents], [agents]);
  const [selectedId, setSelectedId] = useState<string | null>(
    everyone.some((a) => a.id === initialAgentId) ? initialAgentId : null,
  );
  // Per-agent state survives switching between agents. Chats are saved on the server, keyed by
  // agent id (not office seat), and loaded a page at a time; settings last for this visit.
  const { chats, load, loadOlder, setMessages, refreshLatest } = useAgentChats();
  const { plans, failed: plansFailed, refresh: refreshPlans } = usePlans();
  const [settings, setSettings] = useState<Record<string, AgentSettings>>({});
  const leftRef = useRef<HTMLDivElement>(null);

  const agentStatus = useAgentStatus(campaignId);
  const { refresh: refreshStatus } = agentStatus;
  const [login, setLogin] = useState<LoginRequest | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);

  // A change in any agent's status may change the task board too.
  const statusSignature = agentStatus.data?.agents.map((a) => `${a.agentType}:${a.status}:${a.task?.id ?? ''}`).join('|') ?? '';
  useEffect(() => {
    if (statusSignature) refreshPlans();
  }, [statusSignature, refreshPlans]);

  const actions = useMemo<TaskActions>(
    () => ({
      login: setLogin,
      retrying,
      retry: async (taskId: string) => {
        setRetrying(taskId);
        try {
          await fetch(`/api/agents/tasks/${encodeURIComponent(taskId)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'retry' }),
          });
        } finally {
          setRetrying(null);
          refreshStatus();
          refreshPlans();
        }
      },
    }),
    [retrying, refreshStatus, refreshPlans],
  );

  /** Props for an agent's status popover, from the live status. */
  const popoverProps = (a: WorkspaceAgent) => {
    const status = agentStatus.byAgent(a.role.id);
    return {
      agent: a,
      status,
      sandbox: agentStatus.data?.sandbox ?? null,
      skew: agentStatus.skew,
      loading: !agentStatus.data && !agentStatus.failed,
      onLogin: (st: AgentStatus) =>
        st.task && setLogin({ taskId: st.task.id, agentName: a.role.name, reason: st.waitingFor?.reason ?? '', accent: a.role.accent }),
      onRetry: (st: AgentStatus) => st.task && actions.retry(st.task.id),
      retrying: !!status?.task && retrying === status.task.id,
    };
  };

  const setSelection = useCallback((id: string | null) => {
    setSelectedId(id);
    // Mirror the selection in ?agent=… without navigating, so the page stays put and links restore it.
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('agent', id);
    else url.searchParams.delete('agent');
    window.history.replaceState(window.history.state, '', url);
  }, []);

  const selectFromOffice = useCallback(
    (id: string) => {
      setSelection(id);
      // On narrow screens the office sits below the left column; bring the panel into view.
      requestAnimationFrame(() => {
        const top = leftRef.current?.getBoundingClientRect().top ?? 0;
        if (top < 0 || top > window.innerHeight * 0.6) leftRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    },
    [setSelection],
  );

  // When a plan changes (finishes, needs an answer, fails), the Master Agent has posted about it in
  // its chat: pick that message up if the chat is open.
  const masterId = MASTER_AGENT.role.id;
  const masterChatReady = chats[masterId]?.status === 'ready';
  const planSignature = useMemo(() => planKey(plans), [plans]);
  useEffect(() => {
    if (masterChatReady && planSignature) refreshLatest(masterId);
  }, [planSignature, masterChatReady, masterId, refreshLatest]);

  const agent = everyone.find((a) => a.id === selectedId) ?? null;
  const openMaster = () => setSelection(MASTER_AGENT.id);

  const panel = agent && (
    <AgentPanel
      // Remount per agent so the tabs reopen on Chat whenever the selection changes.
      key={agent.id}
      agent={agent}
      variant={agent.id === MASTER_AGENT.id ? 'master' : 'agent'}
      chat={chats[agent.role.id] ?? EMPTY_CHAT}
      onLoad={() => load(agent.role.id)}
      onLoadOlder={(cursor) => loadOlder(agent.role.id, cursor)}
      onMessages={(update) => setMessages(agent.role.id, update)}
      onRefreshChat={() => refreshLatest(masterId)}
      settings={settings[agent.role.id] ?? DEFAULT_SETTINGS}
      onSettings={(next) => setSettings((s) => ({ ...s, [agent.role.id]: next }))}
      plans={plans}
      plansFailed={plansFailed}
      onPlansChanged={refreshPlans}
      computer={{ campaignId, sandbox: agentStatus.data?.sandbox ?? null }}
      onOpenMaster={agent.id === MASTER_AGENT.id ? undefined : openMaster}
      onClose={children ? () => setSelection(null) : undefined}
      closeLabel={closeLabel}
    />
  );

  const working = agents.filter((a) => isWorking(agentStatus.byAgent(a.role.id))).length;
  const selectedSeat = agents.find((a) => a.id === selectedId) ?? null;

  return (
    <TaskActionsContext.Provider value={actions}>
    <div className="grid gap-6 lg:grid-cols-2">
      <div ref={leftRef} className="flex min-w-0 scroll-mt-[92px] flex-col gap-6">
        {roster && (
          <div className={enter}>
            <AgentRoster
              agents={agents}
              plans={plans}
              selectedId={selectedId}
              onSelect={setSelection}
              statusOf={(a) => agentStatus.byAgent(a.role.id)}
              working={working}
              popoverProps={popoverProps}
            />
          </div>
        )}

        {panel ? (
          <div className={enter} style={roster ? { animationDelay: '80ms', animationFillMode: 'both' } : undefined}>
            {panel}
          </div>
        ) : children ? (
          <>
            <div className={enter}>
              <MasterAgentCard variant="overview" plans={plans} team={agents} onOpen={openMaster} />
            </div>
            {children}
          </>
        ) : (
          <div className={enter} style={{ animationDelay: '80ms', animationFillMode: 'both' }}>
            <NoAgentSelected hasOffice={!!scene} />
          </div>
        )}
      </div>

      {/* Right half: the campaign's AI agent office, with clickable agents. On large screens it sticks
          below the 76px header (+8px main padding) and fills the rest of the viewport (24px gap below). */}
      <div
        className={cn(enter, 'min-w-0 lg:sticky lg:top-[84px] lg:h-[max(420px,calc(100dvh-108px))] lg:self-start')}
        style={{ animationDelay: '80ms', animationFillMode: 'both' }}
      >
        <OfficeCard
          office={office}
          scene={scene}
          selectedId={selectedId}
          onSelectAgent={selectFromOffice}
          working={agentStatus.data ? working : null}
          statusOf={(roleId) => agentStatus.byAgent(roleId)?.status ?? null}
          renderPopover={
            selectedSeat
              ? (anchor, dismissed, onDismiss) => <AnchoredStatusPopover {...popoverProps(selectedSeat)} anchor={anchor} open={!dismissed} onDismiss={onDismiss} />
              : undefined
          }
        />
      </div>
    </div>
    <LoginSession
      request={login}
      onClose={() => {
        setLogin(null);
        refreshStatus();
      }}
      onDone={() => {
        setLogin(null);
        refreshStatus();
        refreshPlans();
      }}
    />
    </TaskActionsContext.Provider>
  );
}

/** Changes whenever any plan's status or progress changes. */
function planKey(plans: PlanWithTasks[] | null): string {
  return plans ? plans.map((p) => `${p.id}:${p.status}:${p.updatedAt}`).join('|') : '';
}

type PopoverProps = Omit<React.ComponentProps<typeof AnchoredStatusPopover>, 'anchor' | 'open' | 'onDismiss'>;

function AgentRoster({
  agents,
  plans,
  selectedId,
  onSelect,
  statusOf,
  working,
  popoverProps,
}: {
  agents: WorkspaceAgent[];
  plans: PlanWithTasks[] | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  statusOf: (agent: WorkspaceAgent) => AgentStatus | null;
  working: number;
  popoverProps: (agent: WorkspaceAgent) => PopoverProps;
}) {
  return (
    <section className={cn(card, 'p-5 sm:p-6')}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-[#20212A]">Your AI team</h2>
          <p className="mt-0.5 text-sm text-[#20212A]/50">Give the Master Agent a task, or ask any agent a question</p>
        </div>
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
            working ? 'bg-[#E8F0FD] text-[#2F6FDB]' : 'bg-[#20212A]/[0.05] text-[#20212A]/55',
          )}
        >
          <span className={cn('size-1.5 rounded-full', working ? 'animate-pulse bg-[#2F6FDB]' : 'bg-[#20212A]/30')} />
          {working ? `${working} working` : 'All idle'}
        </span>
      </div>

      {/* The team lead: larger and highlighted, above the specialists it coordinates. */}
      <div className="mt-4">
        <MasterAgentCard variant="roster" plans={plans} team={agents} selected={selectedId === MASTER_AGENT.id} onOpen={() => onSelect(MASTER_AGENT.id)} />
      </div>

      {/* One row; scrolls if the team grows. The selected agent's status popover floats above it. */}
      <div role="radiogroup" aria-label="AI agents" className="-mx-1 mt-4 flex gap-3 overflow-x-auto px-1 pb-1">
        {agents.map((agent) => (
          <RosterItem
            key={agent.id}
            agent={agent}
            status={statusOf(agent)}
            selected={agent.id === selectedId}
            onSelect={() => onSelect(agent.id)}
            popover={popoverProps(agent)}
          />
        ))}
      </div>
    </section>
  );
}

function RosterItem({
  agent,
  status,
  selected,
  onSelect,
  popover,
}: {
  agent: WorkspaceAgent;
  status: AgentStatus | null;
  selected: boolean;
  onSelect: () => void;
  popover: PopoverProps;
}) {
  const { role } = agent;
  const ref = useRef<HTMLButtonElement>(null);
  // The popover opens with the selection; dismissing it (Escape, click outside) keeps the selection.
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (selected) setDismissed(false);
  }, [selected]);
  const label = statusLabel(status);

  return (
    <>
      <button
        ref={ref}
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={() => {
          onSelect();
          setDismissed(false);
        }}
        className={cn(
          'group relative flex min-w-[118px] flex-1 flex-col items-center rounded-3xl px-3 pb-3.5 pt-3 text-center outline-none transition duration-300',
          'focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2',
          selected ? 'shadow-[0_14px_28px_-16px_var(--accent)] ring-2 ring-[var(--accent)]' : 'bg-[#FAF9FD] ring-1 ring-[#20212A]/[0.05] hover:-translate-y-0.5 hover:bg-[#F4F2F9]',
        )}
        style={{ '--accent': role.accent, backgroundColor: selected ? role.tint : undefined } as CSSProperties}
      >
        <AgentAvatar agent={agent} size={64} className={cn('transition-transform duration-300', selected ? 'scale-105' : 'group-hover:scale-105')} />
        <span className={cn('mt-2.5 text-sm font-semibold leading-tight', selected ? '' : 'text-[#20212A]')} style={selected ? { color: role.accent } : undefined}>
          {role.name}
        </span>
        <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#20212A]/50">
          <span className={cn('size-1.5 rounded-full', label.dot)} /> {label.text}
        </span>
      </button>
      {selected && <AnchoredStatusPopover {...popover} anchor={() => ref.current} open={!dismissed} onDismiss={() => setDismissed(true)} />}
    </>
  );
}

function NoAgentSelected({ hasOffice }: { hasOffice: boolean }) {
  return (
    <section className={cn(card, 'flex flex-col items-center px-6 py-14 text-center')}>
      <span className="flex size-14 items-center justify-center rounded-2xl bg-[#FFECEC] text-[#FF5C5C]">
        <MousePointerClick className="size-6" />
      </span>
      <p className="mt-4 font-semibold text-[#20212A]">Pick an agent to get started</p>
      <p className="mt-1 max-w-xs text-sm text-[#20212A]/50">
        Choose someone from your team above{hasOffice ? ', or click an agent in the office' : ''} to open their chat, history and settings.
      </p>
    </section>
  );
}
