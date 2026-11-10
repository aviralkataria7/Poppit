'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MousePointerClick } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Office } from '@/lib/offices';
import type { OfficeScene } from '@/lib/office-scene';
import { OfficeCard } from '@/components/overview/office-card';
import { MASTER_AGENT, type WorkspaceAgent } from '@/lib/agent-roles';
import type { AgentStatus, PlanWithTasks } from '@/lib/orchestration/types';
import { AgentPanel, DEFAULT_SETTINGS, type AgentSettings } from './agent-panel';
import { EMPTY_CHAT, useAgentChats } from './use-agent-chats';
import { MasterAgentCard } from './master-agent-card';
import { usePlans } from './use-plans';
import { isWorking, useAgentStatus } from './use-agent-status';
import { AnchoredStatusPopover } from './agent-status-popover';
import { LoginSession, type LoginRequest } from './computer-view';
import { TaskActionsContext, type TaskActions } from './task-actions';
import { AgentRail } from './agent-rail';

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
//   AI Agent page:  <AgentWorkspace … />                       icon bar + full-height panel (Master Agent first)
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
    // The AI Agent page always shows someone: the Master Agent unless a link picked another agent.
    everyone.some((a) => a.id === initialAgentId) ? initialAgentId : roster ? MASTER_AGENT.id : null,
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

  // Agents post into the Master Agent chat while they work (e.g. a preview of each image the
  // Creator makes). Their current step changes when that happens, so pick new messages up then.
  const stepSignature = agentStatus.data?.agents.map((a) => `${a.agentType}:${a.currentStep ?? ''}`).join('|') ?? '';
  const masterReadyForSteps = chats[MASTER_AGENT.role.id]?.status === 'ready';
  useEffect(() => {
    if (stepSignature && masterReadyForSteps) refreshLatest(MASTER_AGENT.role.id);
  }, [stepSignature, masterReadyForSteps, refreshLatest]);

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
      fill={roster}
    />
  );

  const working = agents.filter((a) => isWorking(agentStatus.byAgent(a.role.id))).length;
  const selectedSeat = agents.find((a) => a.id === selectedId) ?? null;

  return (
    <TaskActionsContext.Provider value={actions}>
    <div className="grid gap-6 lg:grid-cols-2">
      {roster ? (
        // AI Agent page: the team as a slim icon bar, and the selected agent's chat beside it at
        // full height (sticky below the header on large screens, like the office).
        <div
          ref={leftRef}
          className={cn(enter, 'flex min-w-0 scroll-mt-[92px] flex-col gap-4 lg:sticky lg:top-[84px] lg:h-[max(560px,calc(100dvh-108px))] lg:flex-row lg:self-start')}
        >
          <AgentRail agents={agents} selectedId={selectedId} onSelect={setSelection} statusOf={(a) => agentStatus.byAgent(a.role.id)} working={working} />
          <div className="min-w-0 flex-1 lg:h-full">{panel ?? <NoAgentSelected hasOffice={!!scene} />}</div>
        </div>
      ) : (
      <div ref={leftRef} className="flex min-w-0 scroll-mt-[92px] flex-col gap-6">
        {panel ? (
          <div className={enter}>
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
      )}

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
              ? (anchor, dismissed, onDismiss) => (
                  // Keyed by agent: the positioner keeps the element it first anchored to, so a new
                  // selection needs a fresh popover to move to the newly selected character.
                  <AnchoredStatusPopover key={selectedSeat.id} {...popoverProps(selectedSeat)} anchor={anchor} open={!dismissed} onDismiss={onDismiss} />
                )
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

function NoAgentSelected({ hasOffice }: { hasOffice: boolean }) {
  return (
    <section className={cn(card, 'flex flex-col items-center px-6 py-14 text-center')}>
      <span className="flex size-14 items-center justify-center rounded-2xl bg-[#FFECEC] text-[#FF5C5C]">
        <MousePointerClick className="size-6" />
      </span>
      <p className="mt-4 font-semibold text-[#20212A]">Pick an agent to get started</p>
      <p className="mt-1 max-w-xs text-sm text-[#20212A]/50">
        Choose someone from the bar{hasOffice ? ', or click an agent in the office' : ''} to open their chat, tasks, computer and settings.
      </p>
    </section>
  );
}
