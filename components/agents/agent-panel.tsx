'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Tabs } from '@base-ui/react/tabs';
import { Switch } from '@base-ui/react/switch';
import { ArrowLeft, ArrowRight, ArrowUp, Check, ClipboardList, ExternalLink, FileText, Film, History, Loader2, MessageCircle, MessagesSquare, Monitor, Music, Paperclip, RotateCw, SlidersHorizontal, X } from 'lucide-react';
import { DriveButton, DriveIcon } from '@/components/drive/drive-button';
import { videoPreviewSrc } from '@/lib/imagekit/transformations';
import { driveThumb, isDriveUrl } from '@/lib/drive/links';
import { uploadVideo } from '@/components/media/upload-video';
import type { MessageAttachment } from '@/lib/agent-chats';
import { MAX_DOCUMENTS_CHARS, MAX_DOCUMENT_CHARS, isTextFile, type MessageDocument } from '@/lib/chat-documents';
import { cn } from '@/lib/utils';
import type { WorkspaceAgent } from '@/lib/agent-roles';
import type { AgentSettings } from '@/lib/agent-settings';
import type { CampaignAgentStatus, PlanWithTasks } from '@/lib/orchestration/types';
import { ComputerPreview } from './computer-view';
import type { ChatMessage, ChatState } from './use-agent-chats';
import { FormattedText } from './formatted-text';
import { PlanBoard, StatusPill, TaskRow, planProgress } from './plan-board';
import { focusPlan, planAction, type PlanActionType } from './use-plans';

// The selected agent's workspace, used on the AI Agent page and, when an agent is clicked, on the
// Overview page.
//   Specialists:   Chat · History · Computer · Settings. Chat is for questions; their tasks come
//                  from the Master Agent and are listed under History.
//   Master Agent:  Chat · Tasks · Computer · Settings. Chat is where work is requested; Tasks is the
//                  plan board.
// Computer shows the campaign's shared desktop sandbox, live; click it for the big screen.
// Chat state, plans and settings are owned by the parent so they survive switching agents. Chats
// are saved on the server: the latest messages load when the panel opens, older ones on scroll-up.

export type { WorkspaceAgent, ChatMessage };

export { DEFAULT_SETTINGS, type AgentSettings } from '@/lib/agent-settings';

const card = 'rounded-[28px] bg-white shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04]';

type Props = {
  agent: WorkspaceAgent;
  chat: ChatState;
  /** Loads the latest saved messages. */
  onLoad: () => void;
  /** Loads the saved messages just older than `cursor`. */
  onLoadOlder: (cursor: string) => void;
  onMessages: (update: (prev: ChatMessage[]) => ChatMessage[]) => void;
  settings: AgentSettings;
  onSettings: (next: AgentSettings) => void;
  /** Shows a back button that closes the panel (e.g. to return to the Overview cards). */
  onClose?: () => void;
  closeLabel?: string;
  variant?: 'agent' | 'master';
  /** The user's recent plans (null while loading). */
  plans: PlanWithTasks[] | null;
  plansFailed: boolean;
  /** Reload plans after something may have changed them. */
  onPlansChanged: () => void;
  /** Pick up messages saved outside this chat's own replies (Master Agent results, notes). */
  onRefreshChat: () => void;
  /** Opens the Master Agent (from a specialist's panel). */
  onOpenMaster?: () => void;
  /** The campaign computer, for the Computer tab. */
  computer: { campaignId: string; sandbox: CampaignAgentStatus['sandbox'] | null };
  /** Fill the parent's height (the AI Agent page): the chat grows to the full height. */
  fill?: boolean;
};

type TabValue = 'chat' | 'history' | 'tasks' | 'computer' | 'settings';

export function AgentPanel({
  agent,
  chat,
  onLoad,
  onLoadOlder,
  onMessages,
  settings,
  onSettings,
  onClose,
  closeLabel = 'Back',
  variant = 'agent',
  plans,
  plansFailed,
  onPlansChanged,
  onRefreshChat,
  onOpenMaster,
  computer,
  fill = false,
}: Props) {
  const { role } = agent;
  const isMaster = variant === 'master';
  const [tab, setTab] = useState<TabValue>('chat');
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const act = async (planId: string, action: PlanActionType) => {
    setBusyPlanId(planId);
    setActionError(null);
    const error = await planAction(planId, action);
    setBusyPlanId(null);
    if (error) setActionError(error);
    onPlansChanged();
    onRefreshChat();
  };

  // Load the saved chat the first time this agent is opened.
  useEffect(() => {
    if (chat.status === 'idle') onLoad();
  }, [chat.status, onLoad]);

  const tabs: { value: TabValue; label: string; Icon: typeof MessageCircle }[] = [
    { value: 'chat', label: 'Chat', Icon: MessageCircle },
    isMaster ? { value: 'tasks', label: 'Tasks', Icon: ClipboardList } : { value: 'history', label: 'History', Icon: History },
    // Hidden while the agents' Chrome is a visible window on this machine: you watch it there.
    ...(computer.sandbox?.liveView === false ? [] : [{ value: 'computer' as const, label: 'Computer', Icon: Monitor }]),
    { value: 'settings', label: 'Settings', Icon: SlidersHorizontal },
  ];

  return (
    <section className={cn(card, 'p-5 animate-in fade-in duration-300 sm:p-6', fill && 'flex flex-col lg:h-full lg:min-h-0')} style={{ '--accent': role.accent, '--tint': role.tint } as CSSProperties}>
      <div className="flex items-center gap-3.5">
        <AgentAvatar agent={agent} size={48} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-bold tracking-tight text-[#20212A]">
            {role.name} <span aria-hidden>{role.emoji}</span>
          </h2>
          <p className="truncate text-sm text-[#20212A]/50">{role.tagline}</p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-sm font-medium text-[#20212A]/55 transition hover:bg-[#F4F2F9] hover:text-[#20212A] active:scale-[0.98]"
          >
            <ArrowLeft className="size-4" />
            <span className="hidden sm:inline">{closeLabel}</span>
            <span className="sr-only sm:hidden">{closeLabel}</span>
          </button>
        )}
      </div>

      <Tabs.Root value={tab} onValueChange={(v) => setTab(v as TabValue)} className={cn('mt-5', fill && 'flex flex-col lg:min-h-0 lg:flex-1')}>
        <Tabs.List className="relative z-0 flex gap-1 rounded-2xl bg-[#F4F2F9] p-1" aria-label={`${role.name} workspace`}>
          {tabs.map(({ value, label, Icon }) => (
            <Tabs.Tab
              key={value}
              value={value}
              className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl text-sm font-medium text-[#20212A]/55 outline-none transition-colors hover:text-[#20212A] focus-visible:ring-2 focus-visible:ring-[var(--accent)] data-[active]:font-semibold data-[active]:text-[var(--accent)]"
            >
              <Icon className="size-4 shrink-0" />
              {/* Four tabs: icons only on phones, with the label kept for screen readers. */}
              <span className="max-sm:sr-only">{label}</span>
            </Tabs.Tab>
          ))}
          <Tabs.Indicator className="absolute left-[var(--active-tab-left)] top-[var(--active-tab-top)] -z-10 h-[var(--active-tab-height)] w-[var(--active-tab-width)] rounded-xl bg-white shadow-sm ring-1 ring-[#20212A]/5 transition-all duration-300" />
        </Tabs.List>

        <Tabs.Panel value="chat" className={cn('mt-4 space-y-3 outline-none', fill && 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col')}>
          {isMaster ? (
            <ActivePlanStrip plan={focusPlan(plans)} busy={busyPlanId !== null} error={actionError} onAction={act} onView={() => setTab('tasks')} />
          ) : (
            <MasterOnlyNote agent={agent} onOpenMaster={onOpenMaster} />
          )}
          <ChatTab
            agent={agent}
            chat={chat}
            onLoad={onLoad}
            onLoadOlder={onLoadOlder}
            onMessages={onMessages}
            settings={settings}
            // The Master Agent may have created or changed a plan while replying.
            onReplyDone={isMaster ? onPlansChanged : undefined}
            fill={fill}
          />
        </Tabs.Panel>
        {isMaster ? (
          <Tabs.Panel value="tasks" className={cn('mt-4 space-y-3 outline-none', fill && 'lg:min-h-0 lg:flex-1 lg:overflow-y-auto')}>
            {actionError && <p className="rounded-xl bg-[#FFF4F4] px-3 py-2 text-sm text-[#B42318]" role="alert">{actionError}</p>}
            <PlanBoard plans={plans} failed={plansFailed} busyPlanId={busyPlanId} onAction={act} onOpenChat={() => setTab('chat')} />
          </Tabs.Panel>
        ) : (
          <Tabs.Panel value="history" className={cn('mt-4 outline-none', fill && 'lg:min-h-0 lg:flex-1 lg:overflow-y-auto')}>
            <HistoryTab agent={agent} chat={chat} plans={plans} onOpenChat={() => setTab('chat')} onOpenMaster={onOpenMaster} />
          </Tabs.Panel>
        )}
        <Tabs.Panel value="computer" className={cn('mt-4 outline-none', fill && 'lg:min-h-0 lg:flex-1 lg:overflow-y-auto')}>
          <ComputerPreview campaignId={computer.campaignId} sandbox={computer.sandbox} agentName={role.name} />
          <p className="mt-3 text-xs text-[#20212A]/45">
            One computer per campaign, shared by the whole team, so logins and files carry over. It sleeps after a few idle minutes and wakes when needed.
          </p>
        </Tabs.Panel>
        <Tabs.Panel value="settings" className={cn('mt-4 outline-none', fill && 'lg:min-h-0 lg:flex-1 lg:overflow-y-auto')}>
          <SettingsTab agent={agent} settings={settings} onSave={onSettings} />
        </Tabs.Panel>
      </Tabs.Root>
    </section>
  );
}

// ---------- Master Agent: current plan ----------

function ActivePlanStrip({
  plan,
  busy,
  error,
  onAction,
  onView,
}: {
  plan: PlanWithTasks | null;
  busy: boolean;
  error: string | null;
  onAction: (planId: string, action: PlanActionType) => void;
  onView: () => void;
}) {
  if (!plan) return null;
  const { done, total } = planProgress(plan);
  return (
    <div className="rounded-2xl bg-[var(--tint)]/60 p-3 ring-1 ring-[var(--accent)]/15 animate-in fade-in duration-300">
      <div className="flex items-center gap-2.5">
        <ClipboardList className="size-4 shrink-0 text-[var(--accent)]" />
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-[#20212A]">{plan.goal}</p>
        <StatusPill status={plan.status} />
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white">
          <span className="block h-full rounded-full bg-[var(--accent)] transition-all duration-500" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
        </span>
        <span className="text-xs font-medium text-[#20212A]/50">
          {done}/{total}
        </span>
        {plan.status === 'awaiting_approval' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAction(plan.id, 'approve')}
            className="inline-flex h-7 items-center rounded-lg bg-[var(--accent)] px-2.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-40"
          >
            Approve
          </button>
        )}
        <button type="button" onClick={onView} className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[var(--accent)] transition hover:bg-white">
          View tasks <ArrowRight className="size-3.5" />
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-[#B42318]" role="alert">{error}</p>}
    </div>
  );
}

// ---------- specialists: work comes from the Master Agent ----------

function MasterOnlyNote({ agent, onOpenMaster }: { agent: WorkspaceAgent; onOpenMaster?: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl bg-[#FAF9FD] px-3.5 py-2.5 text-xs text-[#20212A]/55 ring-1 ring-[#20212A]/[0.04]">
      <span className="min-w-0 flex-1">
        Ask {agent.role.name} anything. New work is assigned by the <span className="font-semibold text-[#20212A]/75">Master Agent</span>.
      </span>
      {onOpenMaster && (
        <button type="button" onClick={onOpenMaster} className="inline-flex shrink-0 items-center gap-1 font-semibold text-[var(--accent)] hover:underline">
          Give the team a task <ArrowRight className="size-3.5" />
        </button>
      )}
    </p>
  );
}

// ---------- avatar ----------

export function AgentAvatar({ agent, size, className }: { agent: WorkspaceAgent; size: number; className?: string }) {
  const { role, avatar } = agent;
  return (
    <span
      aria-hidden
      className={cn('relative flex shrink-0 items-end justify-center overflow-hidden rounded-[30%] ring-1 ring-black/5', className)}
      style={{ width: size, height: size, backgroundColor: role.tint }}
    >
      {avatar ? (
        // eslint-disable-next-line @next/next/no-img-element -- frame from the office scene bundle
        <img src={avatar} alt="" draggable={false} className="h-[92%] w-auto select-none object-contain object-bottom" />
      ) : (
        <span className="self-center leading-none" style={{ fontSize: size * 0.5 }}>{role.emoji}</span>
      )}
      <span className="absolute bottom-[6%] right-[6%] flex items-center justify-center rounded-full bg-white leading-none shadow-sm" style={{ width: size * 0.36, height: size * 0.36, fontSize: size * 0.2 }}>
        {role.emoji}
      </span>
    </span>
  );
}

// ---------- chat ----------

const isToday = (at: number) => new Date(at).toDateString() === new Date().toDateString();
// Saved chats span days: show the date for anything before today.
const timeFmt = (at: number) =>
  isToday(at)
    ? new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const newId = () => Math.random().toString(36).slice(2, 10);
// Start loading older messages when the reader scrolls within this many pixels of the top.
const LOAD_OLDER_THRESHOLD = 120;

type ChatTabProps = {
  agent: WorkspaceAgent;
  chat: ChatState;
  onLoad: () => void;
  onLoadOlder: (cursor: string) => void;
  onMessages: Props['onMessages'];
  settings: AgentSettings;
  /** Called after each reply finishes (successfully or not). */
  onReplyDone?: () => void;
  /** Grow to the available height instead of a fixed one. */
  fill?: boolean;
};

function ChatTab({ agent, chat, onLoad, onLoadOlder, onMessages, settings, onReplyDone, fill = false }: ChatTabProps) {
  const { role } = agent;
  const { messages, status, hasMore, cursor, olderStatus } = chat;
  const ready = status === 'ready';
  const [draft, setDraft] = useState('');
  // waiting: request sent, no reply text yet (shows the typing dots). streaming: reply arriving.
  const [phase, setPhase] = useState<'idle' | 'waiting' | 'streaming'>('idle');
  const busy = phase !== 'idle';
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Distance from the reader's position to the bottom of the list, to restore after older
  // messages are added above.
  const fromBottomRef = useRef(0);
  const prevFirstIdRef = useRef<string | undefined>(undefined);
  const shownRef = useRef(false);

  const firstId = messages[0]?.id;
  const last = messages[messages.length - 1];
  const lastId = last?.id;
  const lastLength = last?.text.length ?? 0;

  // Stop any reply in flight when the panel closes or another agent is picked.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Follow the conversation's end: on first load, new messages and streaming text. Adding older
  // messages above leaves the last message unchanged, so it doesn't move the view.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    // Jump straight to the end when the chat first shows; glide for new messages after that.
    const instant = !shownRef.current || phase === 'streaming';
    if (ready) shownRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: instant ? 'auto' : 'smooth' });
    fromBottomRef.current = el.clientHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the conversation's end matters
  }, [lastId, lastLength, phase, ready]);

  // Older messages were added above: keep the reader looking at the same message.
  useLayoutEffect(() => {
    const el = listRef.current;
    const prev = prevFirstIdRef.current;
    prevFirstIdRef.current = firstId;
    if (!el || !prev || prev === firstId) return;
    el.scrollTop = el.scrollHeight - fromBottomRef.current;
  }, [firstId]);

  const maybeLoadOlder = () => {
    const el = listRef.current;
    if (!el || !ready || !hasMore || !cursor || olderStatus !== 'idle') return;
    if (el.scrollTop > LOAD_OLDER_THRESHOLD) return;
    fromBottomRef.current = el.scrollHeight - el.scrollTop;
    onLoadOlder(cursor);
  };

  // If the loaded messages don't fill the box there's nothing to scroll, so keep loading until
  // they do (or the start of the chat is reached).
  useEffect(() => {
    maybeLoadOlder();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-check whenever the list or paging state changes
  }, [firstId, ready, hasMore, olderStatus]);

  // Files attached to the next message (uploaded as soon as they're picked; text files are read
  // in the browser and sent with the message instead).
  const [files, setFiles] = useState<{ key: string; name: string; type: MessageAttachment['type'] | 'text'; status: 'uploading' | 'ready' | 'error'; url?: string; text?: string; error?: string }[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploading = files.some((f) => f.status === 'uploading');
  const ready_ = files.filter((f): f is typeof f & { type: MessageAttachment['type']; url: string } => f.status === 'ready' && f.type !== 'text' && !!f.url);
  const readyDocs = files.filter((f): f is typeof f & { text: string } => f.status === 'ready' && f.type === 'text' && typeof f.text === 'string');

  const attach = async (picked: FileList | null) => {
    // Characters already taken by text files on this message, so the total stays within the limit.
    let docChars = files.reduce((n, f) => n + (f.type === 'text' && f.status === 'ready' ? (f.text?.length ?? 0) : 0), 0);
    for (const file of Array.from(picked ?? []).slice(0, 6 - files.length)) {
      const key = newId();
      const type = isTextFile(file) ? 'text' : file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : 'image';
      setFiles((prev) => [...prev, { key, name: file.name, type, status: 'uploading' }]);
      try {
        if (type === 'text') {
          // Check the size before reading, so a huge file isn't loaded just to be refused.
          if (file.size > MAX_DOCUMENT_CHARS * 4) throw new Error(`Text files can be up to ${MAX_DOCUMENT_CHARS.toLocaleString()} characters.`);
          const text = (await file.text()).replace(/\r\n?/g, '\n');
          if (text.includes('\u0000')) throw new Error('That file isn’t plain text.');
          if (!text.trim()) throw new Error('That text file is empty.');
          if (text.length > MAX_DOCUMENT_CHARS) throw new Error(`Text files can be up to ${MAX_DOCUMENT_CHARS.toLocaleString()} characters.`);
          if (docChars + text.length > MAX_DOCUMENTS_CHARS) throw new Error(`Text files on one message can add up to ${MAX_DOCUMENTS_CHARS.toLocaleString()} characters.`);
          docChars += text.length;
          setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, status: 'ready', text } : f)));
          continue;
        }
        let url: string;
        let name = file.name;
        if (type === 'video') {
          const media = await uploadVideo(file);
          url = media.url;
          name = media.name;
        } else {
          const form = new FormData();
          form.append('file', file);
          const res = await fetch('/api/chat/upload', { method: 'POST', body: form });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data?.attachment?.url) throw new Error(typeof data?.error === 'string' ? data.error : 'The upload failed.');
          url = data.attachment.url;
          name = data.attachment.name;
        }
        setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, status: 'ready', url, name } : f)));
      } catch (e) {
        setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, status: 'error', error: e instanceof Error ? e.message : 'The upload failed.' } : f)));
      }
    }
  };

  const send = async (text: string) => {
    const body = text.trim();
    const attachments: MessageAttachment[] = ready_.map((f) => ({ type: f.type, url: f.url, name: f.name }));
    const documents: MessageDocument[] = readyDocs.map((f) => ({ name: f.name, text: f.text }));
    if ((!body && !attachments.length && !documents.length) || busy || !ready || uploading) return;

    const userMessage: ChatMessage = { id: newId(), from: 'user', text: body, at: Date.now(), ...(attachments.length ? { attachments } : {}), ...(documents.length ? { documents } : {}) };
    onMessages((prev) => [...prev, userMessage]);
    setDraft('');
    setFiles([]);
    setPhase('waiting');

    const controller = new AbortController();
    abortRef.current = controller;
    const replyId = newId();
    let replied = false;

    try {
      // The server reads earlier messages from the saved chat; only the new one is sent.
      const res = await fetch(`/api/agents/${encodeURIComponent(role.id)}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The time zone lets the Master Agent schedule tasks in the user's local time.
        body: JSON.stringify({ text: body, ...(attachments.length ? { attachments } : {}), ...(documents.length ? { documents } : {}), settings, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => null);
        throw new Error(typeof data?.error === 'string' ? data.error : '');
      }

      // Remember the saved ids, so refreshes recognise these messages instead of adding them twice.
      const savedUserId = res.headers.get('X-User-Message-Id') ?? undefined;
      const savedReplyId = res.headers.get('X-Reply-Message-Id') ?? undefined;
      if (savedUserId) onMessages((prev) => prev.map((m) => (m.id === userMessage.id ? { ...m, serverId: savedUserId } : m)));

      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        if (!replied) {
          replied = true;
          setPhase('streaming');
          onMessages((prev) => [...prev, { id: replyId, serverId: savedReplyId, from: 'agent', text: value, at: Date.now() }]);
        } else {
          onMessages((prev) => prev.map((m) => (m.id === replyId ? { ...m, text: m.text + value } : m)));
        }
      }
      if (!replied) throw new Error('');
    } catch (error) {
      if (controller.signal.aborted) return;
      const reason = error instanceof Error && error.message ? error.message : '';
      const note = replied
        ? 'My reply was cut off. Please ask again if you need the rest.'
        : reason || "Sorry, I couldn't reply just now. Please try again.";
      onMessages((prev) => [...prev, { id: newId(), from: 'agent', text: note, at: Date.now(), error: true }]);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setPhase('idle');
        inputRef.current?.focus();
        onReplyDone?.();
      }
    }
  };

  return (
    <div className={cn('flex h-[440px] flex-col overflow-hidden rounded-3xl bg-[#FAF9FD] ring-1 ring-[#20212A]/[0.04]', fill && 'lg:h-auto lg:min-h-[320px] lg:flex-1')}>
      <div
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          fromBottomRef.current = el.scrollHeight - el.scrollTop;
          maybeLoadOlder();
        }}
        className="flex-1 space-y-3 overflow-y-auto p-4"
        aria-live="polite"
        aria-busy={!ready || olderStatus === 'loading'}
      >
        {!ready ? (
          <ChatLoadState agent={agent} failed={status === 'error'} onRetry={onLoad} />
        ) : (
          <>
            {hasMore ? (
              <OlderMessagesState status={olderStatus} onRetry={() => cursor && onLoadOlder(cursor)} />
            ) : (
              // The greeting opens the chat, so it shows once the very first message is loaded.
              <Bubble agent={agent} from="agent" text={role.greeting} />
            )}
            {messages.map((m) => (
              <Bubble key={m.id} agent={agent} from={m.from} text={m.text} at={m.at} error={m.error} kind={m.kind} attachments={m.attachments} documents={m.documents} />
            ))}
            {phase === 'waiting' && <TypingBubble agent={agent} />}

            {messages.length === 0 && !busy && (
              <div className="flex flex-wrap gap-2 pl-10 pt-1">
                {role.suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => send(s)}
                    className="rounded-full bg-white px-3 py-1.5 text-left text-xs font-medium text-[#20212A]/75 ring-1 ring-[#20212A]/10 transition hover:text-[var(--accent)] hover:ring-[var(--accent)] active:scale-[0.98]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {files.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 border-t border-[#20212A]/[0.06] bg-white px-2.5 pt-2.5" aria-label="Attached files">
          {files.map((f) => (
            <li
              key={f.key}
              title={f.error ?? f.name}
              className={cn('inline-flex max-w-[220px] items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs ring-1', f.status === 'error' ? 'bg-[#FFF4F4] text-[#B42318] ring-[#B42318]/20' : 'bg-[#F7F6FA] text-[#20212A]/75 ring-[#20212A]/[0.06]')}
            >
              {f.status === 'uploading' ? <Loader2 className="size-3.5 shrink-0 animate-spin" /> : f.type === 'text' ? <FileText className="size-3.5 shrink-0" /> : f.type === 'video' ? <Film className="size-3.5 shrink-0" /> : f.type === 'audio' ? <Music className="size-3.5 shrink-0" /> : <Paperclip className="size-3.5 shrink-0" />}
              <span className="truncate">{f.status === 'error' ? f.error : f.name}</span>
              <button type="button" onClick={() => setFiles((prev) => prev.filter((x) => x.key !== f.key))} aria-label={`Remove ${f.name}`} className="shrink-0 rounded p-0.5 hover:bg-black/5">
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className={cn('flex items-end gap-2 bg-white p-2.5', files.length === 0 && 'border-t border-[#20212A]/[0.06]')}
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,text/plain,.txt"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            void attach(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy || !ready || files.length >= 6}
          aria-label="Attach images, videos, audio or text files"
          title="Attach images, videos, audio or text files"
          className="flex size-10 shrink-0 items-center justify-center rounded-2xl text-[#20212A]/50 transition hover:bg-[#F4F2F9] hover:text-[#20212A] disabled:opacity-40"
        >
          <Paperclip className="size-4" />
        </button>
        <DriveButton
          kinds={['video', 'image', 'audio']}
          multiple
          iconOnly
          label="Add from Google Drive"
          disabled={busy || !ready || files.length >= 6}
          onAdded={(f) => setFiles((prev) => (prev.length >= 6 ? prev : [...prev, { key: `drive-${f.id}-${Date.now()}`, name: f.name, type: f.kind, status: 'ready', url: f.url }]))}
          className="size-10 shrink-0 rounded-2xl transition hover:bg-[#F4F2F9]"
        />
        <textarea
          ref={inputRef}
          value={draft}
          rows={1}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(draft);
            }
          }}
          placeholder={`Message ${role.name}…`}
          aria-label={`Message ${role.name}`}
          className="max-h-32 min-h-10 flex-1 resize-none rounded-2xl bg-[#F7F6FA] px-3.5 py-2.5 text-sm text-[#20212A] outline-none transition [field-sizing:content] placeholder:text-[#20212A]/40 focus:bg-white focus:ring-2 focus:ring-[var(--accent)]/30"
        />
        <button
          type="submit"
          disabled={(!draft.trim() && !ready_.length) || busy || !ready || uploading}
          aria-label="Send message"
          className="flex size-10 shrink-0 items-center justify-center rounded-2xl text-white shadow-[0_8px_16px_-8px_var(--accent)] transition hover:brightness-110 active:scale-95 disabled:opacity-40 disabled:shadow-none"
          style={{ backgroundColor: role.accent }}
        >
          <ArrowUp className="size-4" strokeWidth={2.5} />
        </button>
      </form>
    </div>
  );
}

function ChatLoadState({ agent, failed, onRetry }: { agent: WorkspaceAgent; failed: boolean; onRetry: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center text-center">
      {failed ? (
        <>
          <p className="text-sm font-medium text-[#20212A]">Couldn&apos;t load your chat with {agent.role.name}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3.5 text-sm font-medium text-[#20212A] ring-1 ring-[#20212A]/10 transition hover:text-[var(--accent)] hover:ring-[var(--accent)] active:scale-[0.98]"
          >
            <RotateCw className="size-4" /> Try again
          </button>
        </>
      ) : (
        <p className="inline-flex items-center gap-2 text-sm text-[#20212A]/50">
          <Loader2 className="size-4 animate-spin text-[var(--accent)]" /> Loading chat…
        </p>
      )}
    </div>
  );
}

function OlderMessagesState({ status, onRetry }: { status: ChatState['olderStatus']; onRetry: () => void }) {
  if (status === 'error') {
    return (
      <p className="flex items-center justify-center gap-1.5 py-1 text-xs text-[#20212A]/50">
        Couldn&apos;t load earlier messages.
        <button type="button" onClick={onRetry} className="font-semibold text-[var(--accent)] hover:underline">
          Retry
        </button>
      </p>
    );
  }
  return (
    <p className="flex h-6 items-center justify-center gap-1.5 text-xs text-[#20212A]/40">
      {status === 'loading' && (
        <>
          <Loader2 className="size-3.5 animate-spin text-[var(--accent)]" /> Loading earlier messages…
        </>
      )}
    </p>
  );
}

const KIND_BADGE: Record<'summary' | 'clarification' | 'problem' | 'artifact', { label: string; className: string }> = {
  artifact: { label: '🎨 New image', className: 'bg-[#FFEDE3] text-[#C2410C]' },
  summary: { label: '✓ Results are in', className: 'bg-[#E3F6EE] text-[#0F8A5F]' },
  clarification: { label: 'Needs your answer', className: 'bg-[#FEF3DC] text-[#B45309]' },
  problem: { label: 'Something went wrong', className: 'bg-[#FFF4F4] text-[#B42318]' },
};

function Bubble({
  agent,
  from,
  text,
  at,
  error,
  kind,
  attachments,
  documents,
}: {
  agent: WorkspaceAgent;
  from: 'agent' | 'user';
  text: string;
  at?: number;
  error?: boolean;
  kind?: ChatMessage['kind'];
  attachments?: ChatMessage['attachments'];
  documents?: ChatMessage['documents'];
}) {
  const hasFiles = !!attachments?.length || !!documents?.length;
  const mine = from === 'user';
  // Notes record something the user did elsewhere (e.g. approved a plan on the task board).
  if (kind === 'note') {
    return (
      <p className="py-1 text-center text-[11px] font-medium text-[#20212A]/40">
        {text}
        {at ? ` · ${timeFmt(at)}` : ''}
      </p>
    );
  }
  const badge = !mine && kind ? KIND_BADGE[kind] : undefined;
  return (
    <div className={cn('flex items-end gap-2 animate-in fade-in slide-in-from-bottom-1 duration-300', mine && 'flex-row-reverse')}>
      {!mine && <AgentAvatar agent={agent} size={32} />}
      <div className={cn('max-w-[78%]', mine && 'text-right')}>
        {badge && <span className={cn('mb-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold', badge.className)}>{badge.label}</span>}
        {(text || !hasFiles) && (
        <p
          className={cn(
            'whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-left text-sm leading-relaxed',
            mine
              ? 'rounded-br-md bg-[#20212A] text-white'
              : error
                ? 'rounded-bl-md bg-[#FFF4F4] text-[#B42318] ring-1 ring-[#B42318]/15'
                : 'rounded-bl-md bg-white text-[#20212A] ring-1 ring-[#20212A]/[0.06]',
          )}
          role={error ? 'alert' : undefined}
        >
          {mine ? text : <FormattedText text={text} />}
        </p>
        )}
        {attachments && attachments.length > 0 && <AttachmentPreviews items={attachments} />}
        {documents?.map((d, i) => <DocumentPreview key={`${d.name}-${i}`} doc={d} />)}
        {at && <p className="mt-1 px-1 text-[10px] text-[#20212A]/35">{timeFmt(at)}</p>}
      </div>
    </div>
  );
}

function TypingBubble({ agent }: { agent: WorkspaceAgent }) {
  return (
    <div className="flex items-end gap-2">
      <AgentAvatar agent={agent} size={32} />
      <div className="flex gap-1 rounded-2xl rounded-bl-md bg-white px-3.5 py-3.5 ring-1 ring-[#20212A]/[0.06]" aria-label={`${agent.role.name} is typing`}>
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 animate-bounce rounded-full bg-[var(--accent)] opacity-70" style={{ animationDelay: `${i * 120}ms` }} />
        ))}
      </div>
    </div>
  );
}

/** Files that came with a message: videos and audio play inline; images open full size. */
function AttachmentPreviews({ items }: { items: NonNullable<ChatMessage['attachments']> }) {
  const images = items.filter((a) => a.type === 'image' && !isDriveUrl(a.url));
  const media = items.filter((a) => a.type !== 'image' || isDriveUrl(a.url));
  return (
    <>
      {media.map((m) =>
        isDriveUrl(m.url) ? (
          <DriveAttachment key={m.url} item={m} />
        ) : m.type === 'video' ? (
          <video key={m.url} src={videoPreviewSrc(m.url)} controls playsInline preload="metadata" className="mt-1.5 max-h-72 w-48 rounded-xl bg-black ring-1 ring-[#20212A]/[0.06]" aria-label={m.name} />
        ) : (
          <div key={m.url} className="mt-1.5 rounded-xl bg-[#F7F6FA] p-2 ring-1 ring-[#20212A]/[0.06]">
            <p className="mb-1 flex items-center gap-1.5 truncate text-xs text-[#20212A]/60">
              <Music className="size-3.5 shrink-0" /> {m.name}
            </p>
            <audio src={m.url} controls preload="none" className="h-8 w-60 max-w-full" aria-label={m.name} />
          </div>
        ),
      )}
      {images.length > 0 && <ImagePreviews images={images} />}
    </>
  );
}

/** A text file sent with a message: its name and size, opening to show what it says. */
function DocumentPreview({ doc }: { doc: MessageDocument }) {
  return (
    <details className="group mt-1.5 inline-block w-64 max-w-full rounded-xl bg-[#F7F6FA] text-left ring-1 ring-[#20212A]/[0.06]">
      <summary className="flex cursor-pointer list-none items-center gap-2 p-2 [&::-webkit-details-marker]:hidden">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white">
          <FileText className="size-4 text-[#20212A]/50" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold text-[#20212A]">{doc.name}</span>
          <span className="block text-[11px] text-[#20212A]/50">
            Text · {doc.text.length.toLocaleString()} characters · <span className="group-open:hidden">Show</span>
            <span className="hidden group-open:inline">Hide</span>
          </span>
        </span>
      </summary>
      <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words border-t border-[#20212A]/[0.06] p-2.5 font-sans text-xs leading-relaxed text-[#20212A]/80">{doc.text}</pre>
    </details>
  );
}

/** A file from the user's Google Drive: it stays there, so it's shown as a card that opens it in Drive. */
function DriveAttachment({ item }: { item: NonNullable<ChatMessage['attachments']>[number] }) {
  const [thumb, setThumb] = useState(true);
  return (
    <a href={item.url} target="_blank" rel="noreferrer" className="mt-1.5 flex w-60 max-w-full items-center gap-2.5 rounded-xl bg-[#F7F6FA] p-2 ring-1 ring-[#20212A]/[0.06] transition hover:bg-[#F1EFF6]">
      <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white">
        {thumb && item.type !== 'audio' ? (
          // eslint-disable-next-line @next/next/no-img-element -- Drive thumbnail through Poppit
          <img src={driveThumb(item.url) ?? ''} alt="" onError={() => setThumb(false)} className="size-full object-cover" />
        ) : item.type === 'audio' ? (
          <Music className="size-4 text-[#20212A]/50" />
        ) : (
          <Film className="size-4 text-[#20212A]/50" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-[#20212A]">{item.name}</span>
        <span className="flex items-center gap-1 text-[11px] text-[#20212A]/50">
          <DriveIcon className="size-3" /> Google Drive · {item.type}
        </span>
      </span>
      <ExternalLink className="size-3.5 shrink-0 text-[#20212A]/35" />
    </a>
  );
}

/** Small previews of images that came with a message; each opens full size in a new tab. */
function ImagePreviews({ images }: { images: NonNullable<ChatMessage['attachments']> }) {
  return (
    <div className={cn('mt-1.5 grid gap-1.5', images.length === 1 ? 'grid-cols-1' : 'grid-cols-3')}>
      {images.map((img) => (
        <a
          key={img.url}
          href={img.url}
          target="_blank"
          rel="noreferrer"
          title={img.name}
          className={cn('group block overflow-hidden rounded-xl bg-[#F4F2F9] ring-1 ring-[#20212A]/[0.06]', images.length === 1 ? 'w-40' : 'aspect-square w-20')}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- ImageKit URLs, resized by ImageKit */}
          <img
            src={img.url.includes('imagekit.io') ? `${img.url}${img.url.includes('?') ? '&' : '?'}tr=w-320` : img.url}
            alt={img.name}
            loading="lazy"
            className={cn('w-full object-cover transition-transform duration-300 group-hover:scale-105', images.length === 1 ? 'max-h-48' : 'h-full')}
          />
        </a>
      ))}
    </div>
  );
}

// ---------- history ----------

function HistoryTab({
  agent,
  chat,
  plans,
  onOpenChat,
  onOpenMaster,
}: {
  agent: WorkspaceAgent;
  chat: ChatState;
  plans: PlanWithTasks[] | null;
  onOpenChat: () => void;
  onOpenMaster?: () => void;
}) {
  return (
    <div className="space-y-5">
      <AssignedTasks agent={agent} plans={plans} onOpenMaster={onOpenMaster} />
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#20212A]/40">Your chat</h3>
        <ChatHistory agent={agent} chat={chat} onOpenChat={onOpenChat} />
      </div>
    </div>
  );
}

/** Tasks the Master Agent gave this specialist, newest plan first. */
function AssignedTasks({ agent, plans, onOpenMaster }: { agent: WorkspaceAgent; plans: PlanWithTasks[] | null; onOpenMaster?: () => void }) {
  const tasks = (plans ?? []).flatMap((p) => p.tasks.filter((t) => t.agentType === agent.role.id).map((t) => ({ task: t, events: p.events.filter((e) => e.taskId === t.id) })));
  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#20212A]/40">Tasks from the Master Agent</h3>
      {plans === null ? (
        <p className="flex items-center gap-2 py-3 text-sm text-[#20212A]/50">
          <Loader2 className="size-4 animate-spin text-[var(--accent)]" /> Loading…
        </p>
      ) : tasks.length === 0 ? (
        <p className="rounded-2xl bg-[#FAF9FD] px-3.5 py-3 text-sm text-[#20212A]/50 ring-1 ring-[#20212A]/[0.04]">
          No tasks yet.{' '}
          {onOpenMaster && (
            <button type="button" onClick={onOpenMaster} className="font-semibold text-[var(--accent)] hover:underline">
              Ask the Master Agent
            </button>
          )}
          {onOpenMaster ? ` to put ${agent.role.name} to work.` : ''}
        </p>
      ) : (
        <ul className="max-h-80 space-y-1.5 overflow-y-auto">
          {tasks.map(({ task, events }) => (
            <li key={task.id}>
              <TaskRow task={task} events={events} onOpenChat={onOpenMaster} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ChatHistory({ agent, chat, onOpenChat }: { agent: WorkspaceAgent; chat: ChatState; onOpenChat: () => void }) {
  const messages = chat.messages.filter((m) => !m.error);
  const fromUser = messages.filter((m) => m.from === 'user');

  if (chat.status === 'idle' || chat.status === 'loading') {
    return (
      <p className="flex items-center justify-center gap-2 py-12 text-sm text-[#20212A]/50">
        <Loader2 className="size-4 animate-spin text-[var(--accent)]" /> Loading…
      </p>
    );
  }

  if (chat.status === 'error') {
    return <p className="py-12 text-center text-sm text-[#20212A]/50">Couldn&apos;t load your chat history. Open the Chat tab to try again.</p>;
  }

  if (fromUser.length === 0) {
    return (
      <div className="flex flex-col items-center rounded-3xl border border-dashed border-[#20212A]/10 bg-gradient-to-b from-[#FAF9FD] to-white px-6 py-12 text-center">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-[var(--tint)] text-[var(--accent)]">
          <MessagesSquare className="size-5" />
        </span>
        <p className="mt-4 font-semibold text-[#20212A]">No conversations yet</p>
        <p className="mt-1 max-w-xs text-sm text-[#20212A]/50">Your chats with {agent.role.name} will show up here.</p>
        <button
          type="button"
          onClick={onOpenChat}
          className="mt-5 inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98]"
          style={{ backgroundColor: agent.role.accent }}
        >
          <MessageCircle className="size-4" /> Start a chat
        </button>
      </div>
    );
  }

  const last = messages[messages.length - 1];
  return (
    <ul className="space-y-2">
      <li>
        <button
          type="button"
          onClick={onOpenChat}
          className="flex w-full items-center gap-3 rounded-2xl bg-[#FAF9FD] p-3.5 text-left ring-1 ring-[#20212A]/[0.04] transition hover:bg-[#F4F2F9]"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--tint)] text-[var(--accent)]">
            <MessageCircle className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            {/* Only part of a long chat is loaded, so name it by its latest question. */}
            <span className="block truncate text-sm font-semibold text-[#20212A]">{fromUser[fromUser.length - 1].text}</span>
            <span className="block truncate text-xs text-[#20212A]/50">
              {isToday(last.at) ? 'Today · ' : ''}
              {timeFmt(last.at)}
              {chat.hasMore ? '' : ` · ${messages.length} message${messages.length === 1 ? '' : 's'}`}
            </span>
          </span>
          <span className="shrink-0 rounded-full bg-[var(--tint)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">Current</span>
        </button>
      </li>
    </ul>
  );
}

// ---------- settings ----------

const AUTONOMY: { value: AgentSettings['autonomy']; label: string; hint: string }[] = [
  { value: 'ask', label: 'Ask me first', hint: 'Suggests work and waits for your OK' },
  { value: 'draft', label: 'Draft only', hint: 'Prepares drafts for you to review' },
  { value: 'auto', label: 'Fully automatic', hint: 'Acts on its own within your rules' },
];
const TONES: AgentSettings['tone'][] = ['Friendly', 'Professional', 'Playful', 'Bold'];

function SettingsTab({ agent, settings, onSave }: { agent: WorkspaceAgent; settings: AgentSettings; onSave: (next: AgentSettings) => void }) {
  const [draft, setDraft] = useState(settings);
  const [saved, setSaved] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);
  const set = <K extends keyof AgentSettings>(key: K, value: AgentSettings[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setSaved(false);
  };

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
        setSaved(true);
      }}
    >
      <fieldset>
        <legend className="text-sm font-semibold text-[#20212A]">How much should {agent.role.name} do on its own?</legend>
        <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
          {AUTONOMY.map((o) => {
            const on = draft.autonomy === o.value;
            return (
              <label
                key={o.value}
                className={cn(
                  'cursor-pointer rounded-2xl p-3 ring-1 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--accent)]',
                  on ? 'bg-[var(--tint)] ring-[var(--accent)]' : 'bg-[#FAF9FD] ring-[#20212A]/[0.06] hover:bg-[#F4F2F9]',
                )}
              >
                <input type="radio" name="autonomy" value={o.value} checked={on} onChange={() => set('autonomy', o.value)} className="sr-only" />
                <span className={cn('block text-sm font-semibold', on ? 'text-[var(--accent)]' : 'text-[#20212A]')}>{o.label}</span>
                <span className="mt-0.5 block text-xs text-[#20212A]/50">{o.hint}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-sm font-semibold text-[#20212A]">Tone of voice</legend>
        <div className="mt-2.5 flex flex-wrap gap-2">
          {TONES.map((t) => {
            const on = draft.tone === t;
            return (
              <label
                key={t}
                className={cn(
                  'cursor-pointer rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--accent)]',
                  on ? 'bg-[var(--accent)] text-white ring-[var(--accent)]' : 'bg-white text-[#20212A]/70 ring-[#20212A]/10 hover:text-[#20212A]',
                )}
              >
                <input type="radio" name="tone" value={t} checked={on} onChange={() => set('tone', t)} className="sr-only" />
                {t}
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="divide-y divide-[#20212A]/[0.06] rounded-2xl bg-[#FAF9FD] ring-1 ring-[#20212A]/[0.04]">
        <ToggleRow label="Notify me when tasks finish" hint="Get a notification when this agent completes work" checked={draft.notify} onChange={(v) => set('notify', v)} />
        <ToggleRow label="Use emojis in posts" hint="Let this agent add emojis to captions" checked={draft.emojis} onChange={(v) => set('emojis', v)} />
      </div>

      <div className="flex items-center justify-end gap-3">
        {saved && !dirty && (
          <span className="inline-flex items-center gap-1 text-sm font-medium text-[#1FA97A] animate-in fade-in">
            <Check className="size-4" /> Saved
          </span>
        )}
        <button
          type="button"
          disabled={!dirty}
          onClick={() => setDraft(settings)}
          className="inline-flex h-10 items-center rounded-xl border border-[#20212A]/10 bg-white px-4 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA] disabled:opacity-40"
        >
          Reset
        </button>
        <button
          type="submit"
          disabled={!dirty}
          className="inline-flex h-10 items-center rounded-xl bg-[#20212A] px-4 text-sm font-semibold text-white shadow-[0_10px_20px_-10px_rgba(32,33,42,0.7)] transition hover:bg-[#33343f] active:scale-[0.98] disabled:opacity-40 disabled:shadow-none"
        >
          Save changes
        </button>
      </div>
    </form>
  );
}

function ToggleRow({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 p-3.5">
      <span>
        <span className="block text-sm font-medium text-[#20212A]">{label}</span>
        <span className="block text-xs text-[#20212A]/50">{hint}</span>
      </span>
      <Switch.Root
        checked={checked}
        onCheckedChange={onChange}
        // Track: 44×24 with 2px padding; the 20px thumb is centered and slides 44 − 4 − 20 = 20px.
        className="box-border inline-flex h-6 w-11 shrink-0 items-center rounded-full bg-[#20212A]/15 p-0.5 outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 data-[checked]:bg-[var(--accent)]"
      >
        <Switch.Thumb className="size-5 rounded-full bg-white shadow-[0_1px_3px_rgba(32,33,42,0.25)] transition-transform duration-200 data-[checked]:translate-x-5" />
      </Switch.Root>
    </label>
  );
}
