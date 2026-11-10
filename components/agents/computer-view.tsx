'use client';

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Check, Expand, KeyRound, Loader2, Monitor, MoonStar, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { CampaignAgentStatus } from '@/lib/orchestration/types';

// The campaign computer (E2B desktop sandbox), live.
//   ComputerPreview  the small view in each agent's "Computer" tab; click opens ComputerDialog
//   ComputerDialog   the big screen (view only)
//   LoginSession     "Login now": the user takes over the screen to log in, then presses "Done"
// Stream URLs come from authenticated routes and are never stored in the page.

type SandboxInfo = CampaignAgentStatus['sandbox'];

function useViewUrl(campaignId: string | null, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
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
      if (!res.ok || typeof data?.url !== 'string') throw new Error(typeof data?.error === 'string' ? data.error : 'Could not open the computer.');
      setUrl(data.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the computer.');
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  // A running computer is shown straight away; a paused one waits for the user to wake it.
  useEffect(() => {
    if (enabled && !url && !loading && !error) open();
  }, [enabled, url, loading, error, open]);

  return { url, error, loading, open, reset: () => setUrl(null) };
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
  const { url, error, loading, open, reset } = useViewUrl(campaignId, running);
  const [big, setBig] = useState(false);

  // When the computer goes to sleep, drop the stale stream.
  useEffect(() => {
    if (!running) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the state change
  }, [running]);

  const user = sandbox?.lockedBy === 'user' ? 'You are using it' : sandbox?.lockedBy === 'agent' ? 'An agent is working on it' : null;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-xs text-[#20212A]/55">
        <span className={cn('size-2 rounded-full', running ? 'animate-pulse bg-[#1FA97A]' : sandbox?.state === 'paused' ? 'bg-[#E89B00]' : 'bg-[#20212A]/25')} />
        <span className="font-medium text-[#20212A]/75">{stateLabel[sandbox?.state ?? 'none']}</span>
        {user && <span>· {user}</span>}
      </div>

      <button
        type="button"
        onClick={() => (url ? setBig(true) : open())}
        disabled={!campaignId || loading || sandbox?.state === 'killed'}
        className="group relative block aspect-[16/10] w-full overflow-hidden rounded-2xl bg-[#14151B] text-left ring-1 ring-[#20212A]/10 transition hover:ring-[var(--accent)] disabled:cursor-default"
        aria-label={url ? 'Open the computer on a big screen' : 'Wake the computer'}
      >
        {url ? (
          <>
            {/* Interaction is off in the preview: it's for watching. The big screen is the same view. */}
            <iframe src={url} title={`Campaign computer used by ${agentName}`} className="pointer-events-none size-full" />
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

      {url && <ComputerDialog open={big} onOpenChange={setBig} url={url} title="Campaign computer" subtitle="Live view. Agents work here; you can watch." />}
    </div>
  );
}

function ComputerDialog({
  open,
  onOpenChange,
  url,
  title,
  subtitle,
  footer,
  interactive = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  url: string | null;
  title: string;
  subtitle?: string;
  footer?: React.ReactNode;
  interactive?: boolean;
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
          <div className="relative min-h-0 flex-1 bg-[#14151B]">
            {url ? (
              <iframe src={url} title={title} className={cn('size-full', !interactive && 'pointer-events-none')} allow="clipboard-read; clipboard-write" />
            ) : (
              <div className="flex size-full items-center justify-center text-sm text-white/70">
                <Loader2 className="mr-2 size-5 animate-spin" /> Connecting…
              </div>
            )}
          </div>
          {footer}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export type LoginRequest = { taskId: string; agentName: string; reason: string; accent: string };

/**
 * "Login now": wakes the computer and hands it to the user. They log in on the live screen (the
 * agent never sees it), then press "Done" and the agent continues.
 */
export function LoginSession({ request, onClose, onDone }: { request: LoginRequest | null; onClose: () => void; onDone: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [pageUrl, setPageUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const taskId = request?.taskId ?? null;

  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;
    setUrl(null);
    setError(null);
    (async () => {
      try {
        const res = await fetch(`/api/agents/tasks/${encodeURIComponent(taskId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'login' }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || typeof data?.url !== 'string') throw new Error(typeof data?.error === 'string' ? data.error : 'Could not open the computer.');
        if (!cancelled) {
          setUrl(data.url);
          setPageUrl(data.pageUrl ?? null);
        }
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
      url={url}
      interactive
      title={`${request?.agentName ?? 'Agent'} needs you`}
      subtitle={request?.reason}
      footer={
        <div className="flex flex-wrap items-center gap-3 border-t border-[#20212A]/[0.06] px-4 py-3" style={{ '--accent': request?.accent } as CSSProperties}>
          <KeyRound className="size-4 shrink-0 text-[#20212A]/45" />
          <p className="min-w-0 flex-1 text-xs text-[#20212A]/60">
            You&apos;re in control of the screen{pageUrl ? ` (${pageUrl})` : ''}. Log in yourself; the agent never sees your password. Press Done when you&apos;re finished.
            {error && <span className="mt-1 block font-medium text-[#B42318]" role="alert">{error}</span>}
          </p>
          <button
            type="button"
            onClick={done}
            disabled={finishing || !url}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
          >
            {finishing ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Done
          </button>
        </div>
      }
    />
  );
}
