'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type WheelEvent } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Check, Expand, Globe, KeyRound, Loader2, Monitor, MoonStar, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CampaignAgentStatus } from '@/lib/orchestration/types';

// The campaign computer, live.
//   ComputerPreview  the small view in each agent's "Computer" tab; click opens a big screen
//   LoginSession     "Login now": the user takes over the browser to log in, then presses "Done"
// Two kinds of computer:
//   live    the local Chrome (default): LiveScreen polls a screenshot of the tab about twice a
//           second and, during a login, sends the user's clicks, scrolling and typing back to it
//   stream  an E2B desktop: its noVNC stream in an iframe
// Screens and stream URLs come from authenticated routes and are never stored in the page.

type SandboxInfo = CampaignAgentStatus['sandbox'];
type View = 'stream' | 'live';

/** Opens the computer for watching: wakes it if needed; for E2B, gets the stream URL. */
function useComputer(campaignId: string | null, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const open = useCallback(async () => {
    if (!campaignId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/sandbox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'view' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Could not open the computer.');
      setView(data?.view === 'stream' ? 'stream' : 'live');
      if (data?.view === 'stream') {
        if (typeof data?.url !== 'string') throw new Error('Could not open the computer.');
        setUrl(data.url);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the computer.');
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  // A running computer is shown straight away; a sleeping one waits for the user to wake it.
  useEffect(() => {
    if (enabled && !view && !loading && !error) open();
  }, [enabled, view, loading, error, open]);

  return { url, view, error, loading, open, reset: () => (setUrl(null), setView(null)) };
}

type Shot = { image: string; width: number; height: number; url: string; title: string };

/**
 * The local Chrome tab, live. View only unless `interactive` (during "Login now"), when clicks,
 * scrolling and typing go to the browser.
 */
function LiveScreen({ campaignId, tab, interactive = false, wake = false, className }: { campaignId: string; tab?: string | null; interactive?: boolean; wake?: boolean; className?: string }) {
  const [shot, setShot] = useState<Shot | null>(null);
  const [asleep, setAsleep] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const typed = useRef('');
  const typeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [refresh, setRefresh] = useState(0);

  // Poll the screen while visible: about twice a second when interactive, once a second otherwise.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (stopped) return;
      if (document.visibilityState === 'visible') {
        try {
          const q = new URLSearchParams();
          if (tab) q.set('tab', tab);
          if (wake) q.set('wake', '1');
          const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/screen?${q}`, { cache: 'no-store' });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Could not show the browser.');
          if (!stopped) {
            setAsleep(Boolean(data.asleep));
            if (!data.asleep) setShot(data as Shot);
            setError(null);
          }
        } catch (e) {
          if (!stopped) setError(e instanceof Error ? e.message : 'Could not show the browser.');
        }
      }
      if (!stopped) timer = setTimeout(tick, interactive ? 500 : 1000);
    };
    tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [campaignId, tab, interactive, wake, refresh]);

  const send = useCallback(
    async (input: object) => {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/screen`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tab: tab ?? null, input }),
      }).catch(() => null);
      if (!res?.ok) {
        const data = await res?.json().catch(() => null);
        setError(typeof data?.error === 'string' ? data.error : 'Could not send that to the browser.');
      }
      setRefresh((n) => n + 1);
    },
    [campaignId, tab],
  );

  /** Where on the page (CSS pixels) a pointer event landed. */
  const pointAt = (e: MouseEvent | WheelEvent) => {
    const img = imgRef.current;
    if (!img || !shot) return null;
    const box = img.getBoundingClientRect();
    return { x: Math.round(((e.clientX - box.left) / box.width) * shot.width), y: Math.round(((e.clientY - box.top) / box.height) * shot.height) };
  };

  const flushTyping = () => {
    if (typeTimer.current) clearTimeout(typeTimer.current);
    const text = typed.current;
    typed.current = '';
    if (text) void send({ type: 'text', text });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!interactive || e.metaKey || e.ctrlKey || e.altKey) return;
    const special = ['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Delete'];
    if (special.includes(e.key)) {
      e.preventDefault();
      flushTyping();
      void send({ type: 'key', key: e.key });
    } else if (e.key.length === 1) {
      e.preventDefault();
      // Typing is sent in small batches, so a password isn't one request per letter.
      typed.current += e.key;
      if (typeTimer.current) clearTimeout(typeTimer.current);
      typeTimer.current = setTimeout(flushTyping, 250);
    }
  };

  return (
    <div className={cn('flex min-h-0 flex-col bg-[#14151B]', className)}>
      {shot && (
        <div className="flex items-center gap-2 border-b border-white/10 bg-[#1E1F27] px-3 py-1.5 text-[11px] text-white/60">
          <Globe className="size-3.5 shrink-0" />
          <span className="truncate" title={shot.url}>
            {shot.url}
          </span>
        </div>
      )}
      <div
        tabIndex={interactive ? 0 : -1}
        onKeyDown={onKeyDown}
        onBlur={flushTyping}
        className={cn('relative flex min-h-0 flex-1 items-center justify-center overflow-hidden outline-none', interactive && 'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A98BFF]')}
        aria-label={interactive ? 'Browser screen. Click to use it; typing goes to the browser.' : 'Browser screen (view only)'}
      >
        {shot ? (
          // eslint-disable-next-line @next/next/no-img-element -- a live screenshot (data URL)
          <img
            ref={imgRef}
            src={shot.image}
            alt={shot.title || 'Browser'}
            draggable={false}
            onClick={(e) => {
              if (!interactive) return;
              (e.currentTarget.parentElement as HTMLElement).focus();
              const p = pointAt(e);
              if (p) void send({ type: 'click', ...p });
            }}
            onWheel={(e) => {
              if (!interactive) return;
              const p = pointAt(e);
              if (p) void send({ type: 'scroll', ...p, deltaY: Math.max(-2000, Math.min(2000, e.deltaY * 2)) });
            }}
            className={cn('max-h-full max-w-full select-none object-contain', interactive ? 'cursor-pointer' : 'pointer-events-none')}
          />
        ) : (
          <span className="flex flex-col items-center gap-2 px-6 text-center text-sm text-white/70">
            {asleep ? (
              <>
                <MoonStar className="size-6 text-white/40" /> The browser is asleep. It wakes when an agent needs it.
              </>
            ) : error ? (
              <>
                <Monitor className="size-6 text-white/40" /> {error}
              </>
            ) : (
              <>
                <Loader2 className="size-5 animate-spin" /> Connecting…
              </>
            )}
          </span>
        )}
        {shot && error && <span className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-lg bg-black/70 px-2.5 py-1 text-[11px] text-white">{error}</span>}
      </div>
    </div>
  );
}

const stateLabel: Record<SandboxInfo['state'], string> = {
  none: 'Not started yet',
  creating: 'Starting up…',
  running: 'Running',
  paused: 'Asleep (paused to save resources)',
  killed: 'Shut down',
};

export function ComputerPreview({ campaignId, sandbox, agentName }: { campaignId: string | null; sandbox: SandboxInfo | null; agentName: string }) {
  const running = sandbox?.state === 'running';
  const { url, view, error, loading, open, reset } = useComputer(campaignId, running);
  const [big, setBig] = useState(false);

  // When the computer goes to sleep, drop the stale view.
  useEffect(() => {
    if (!running) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the state change
  }, [running]);

  const user = sandbox?.lockedBy === 'user' ? 'You are using it' : sandbox?.lockedBy === 'agent' ? 'An agent is working on it' : null;
  const showing = (view === 'stream' && url) || (view === 'live' && running && campaignId);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-xs text-[#20212A]/55">
        <span className={cn('size-2 rounded-full', running ? 'animate-pulse bg-[#1FA97A]' : sandbox?.state === 'paused' ? 'bg-[#E89B00]' : 'bg-[#20212A]/25')} />
        <span className="font-medium text-[#20212A]/75">{stateLabel[sandbox?.state ?? 'none']}</span>
        {user && <span>· {user}</span>}
      </div>

      <button
        type="button"
        onClick={() => (showing ? setBig(true) : open())}
        disabled={!campaignId || loading || sandbox?.state === 'killed'}
        className="group relative block aspect-[16/10] w-full overflow-hidden rounded-2xl bg-[#14151B] text-left ring-1 ring-[#20212A]/10 transition hover:ring-[var(--accent)] disabled:cursor-default"
        aria-label={showing ? 'Open the computer on a big screen' : 'Wake the computer'}
      >
        {showing ? (
          <>
            {/* Watching only in the preview; the big screen is the same view. */}
            {view === 'stream' ? (
              <iframe src={url!} title={`Campaign computer used by ${agentName}`} className="pointer-events-none size-full" />
            ) : (
              <LiveScreen campaignId={campaignId!} className="pointer-events-none size-full" />
            )}
            <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg bg-black/55 px-2 py-1 text-[11px] font-semibold text-white opacity-0 backdrop-blur transition group-hover:opacity-100">
              <Expand className="size-3.5" /> Big screen
            </span>
          </>
        ) : (
          <span className="flex size-full flex-col items-center justify-center gap-2 text-center text-sm text-white/70">
            {loading ? (
              <>
                <Loader2 className="size-5 animate-spin" /> Connecting…
              </>
            ) : error ? (
              <>
                <Monitor className="size-6 text-white/40" />
                <span className="max-w-[80%]">{error}</span>
                <span className="text-xs font-semibold text-white">Click to try again</span>
              </>
            ) : sandbox?.state === 'killed' ? (
              <>
                <Monitor className="size-6 text-white/40" /> This campaign&apos;s computer has been shut down.
              </>
            ) : (
              <>
                <MoonStar className="size-6 text-white/40" />
                {sandbox?.state === 'paused' ? 'The computer is asleep.' : 'The computer starts when an agent first needs it.'}
                <span className="text-xs font-semibold text-white">Click to {sandbox?.state === 'paused' ? 'wake it' : 'start it'} and watch</span>
              </>
            )}
          </span>
        )}
      </button>

      {showing && (
        <ComputerDialog open={big} onOpenChange={setBig} title="Campaign computer" subtitle="Live view. Agents work here; you can watch.">
          {view === 'stream' ? (
            <iframe src={url!} title="Campaign computer" className="pointer-events-none size-full" />
          ) : (
            <LiveScreen campaignId={campaignId!} className="size-full" />
          )}
        </ComputerDialog>
      )}
    </div>
  );
}

function ComputerDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  footer,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-[#14151B]/70 backdrop-blur-sm transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup className="fixed inset-2 z-50 flex flex-col overflow-hidden rounded-[24px] bg-white shadow-2xl outline-none transition-[opacity,scale] duration-200 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 sm:inset-6">
          <div className="flex items-center gap-3 border-b border-[#20212A]/[0.06] px-4 py-3">
            <Monitor className="size-5 text-[#20212A]/60" />
            <div className="min-w-0 flex-1">
              <Dialog.Title className="truncate text-sm font-bold text-[#20212A]">{title}</Dialog.Title>
              {subtitle && <Dialog.Description className="truncate text-xs text-[#20212A]/55">{subtitle}</Dialog.Description>}
            </div>
            <Dialog.Close className="flex size-9 items-center justify-center rounded-xl text-[#20212A]/55 transition hover:bg-[#F4F2F9] hover:text-[#20212A]" aria-label="Close">
              <X className="size-4" />
            </Dialog.Close>
          </div>
          <div className="relative flex min-h-0 flex-1 bg-[#14151B]">{children}</div>
          {footer}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export type LoginRequest = { taskId: string; agentName: string; reason: string; accent: string };

type LoginSessionData = { view: View; url: string | null; campaignId: string; tab: string | null; pageUrl: string | null };

/**
 * "Login now": hands the browser to the user (the agent's own tab). They log in on the live
 * screen, so the agent never sees the password, then press "Done" and the agent continues.
 */
export function LoginSession({ request, onClose, onDone }: { request: LoginRequest | null; onClose: () => void; onDone: () => void }) {
  const [session, setSession] = useState<LoginSessionData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const taskId = request?.taskId ?? null;

  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;
    setSession(null);
    setError(null);
    (async () => {
      try {
        const res = await fetch(`/api/agents/tasks/${encodeURIComponent(taskId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'login' }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || (data?.view === 'stream' && typeof data?.url !== 'string')) throw new Error(typeof data?.error === 'string' ? data.error : 'Could not open the computer.');
        if (!cancelled) setSession({ view: data.view === 'stream' ? 'stream' : 'live', url: data.url ?? null, campaignId: data.campaignId, tab: data.tab ?? null, pageUrl: data.pageUrl ?? null });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not open the computer.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  const done = async () => {
    if (!taskId) return;
    setFinishing(true);
    setError(null);
    try {
      const res = await fetch(`/api/agents/tasks/${encodeURIComponent(taskId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'done' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Something went wrong.');
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setFinishing(false);
    }
  };

  return (
    <ComputerDialog
      open={!!request}
      onOpenChange={(open) => !open && onClose()}
      title={`${request?.agentName ?? 'Agent'} needs you`}
      subtitle={request?.reason}
      footer={
        <div className="flex flex-wrap items-center gap-3 border-t border-[#20212A]/[0.06] px-4 py-3" style={{ '--accent': request?.accent } as CSSProperties}>
          <KeyRound className="size-4 shrink-0 text-[#20212A]/45" />
          <p className="min-w-0 flex-1 text-xs text-[#20212A]/60">
            You&apos;re in control of the browser{session?.pageUrl ? ` (${session.pageUrl})` : ''}. Click the page and type to log in yourself; the agent never sees your password. Press Done when you&apos;re finished.
            {error && (
              <span className="mt-1 block font-medium text-[#B42318]" role="alert">
                {error}
              </span>
            )}
          </p>
          <button
            type="button"
            onClick={done}
            disabled={finishing || !session}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
          >
            {finishing ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Done
          </button>
        </div>
      }
    >
      {!session ? (
        <div className="flex size-full items-center justify-center text-sm text-white/70">
          <Loader2 className="mr-2 size-5 animate-spin" /> Connecting…
        </div>
      ) : session.view === 'stream' ? (
        <iframe src={session.url!} title="Campaign computer" className="size-full" allow="clipboard-read; clipboard-write" />
      ) : (
        <LiveScreen campaignId={session.campaignId} tab={session.tab} interactive wake className="size-full" />
      )}
    </ComputerDialog>
  );
}
