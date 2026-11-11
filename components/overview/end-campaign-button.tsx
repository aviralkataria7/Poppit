'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertDialog } from '@base-ui/react/alert-dialog';
import { Loader2, Power } from 'lucide-react';

// "End campaign": stops the campaign's plans, saves the files its agents wrote on the campaign
// computer to permanent storage and shuts the computer down (done by the background worker, usually
// in seconds). Posts, drafts, research and results stay. Asks for confirmation first; while ending,
// it re-checks every few seconds until the campaign shows as ended.

export function EndCampaignButton({ campaignId, campaignName, status }: { campaignId: string; campaignName: string; status: 'active' | 'ending' | 'ended' }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Ending runs in the background: refresh until the server says it's done.
  useEffect(() => {
    if (status !== 'ending') return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [status, router]);

  if (status !== 'active') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#20212A]/45">
        {status === 'ending' && <Loader2 className="size-3.5 animate-spin" />}
        {status === 'ending' ? 'Ending: saving files and shutting down…' : 'Campaign ended'}
      </span>
    );
  }

  const end = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/end`, { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Could not end the campaign.');
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not end the campaign.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Trigger className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[#20212A]/50 transition hover:bg-[#FFF4F4] hover:text-[#B42318]">
        <Power className="size-3.5" /> End campaign
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-[#14151B]/50 backdrop-blur-sm transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <AlertDialog.Popup className="fixed left-1/2 top-1/2 z-50 w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-white p-6 shadow-2xl outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
          <AlertDialog.Title className="text-lg font-bold text-[#20212A]">End “{campaignName}”?</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-[#20212A]/60">
            The team stops all its tasks and the campaign computer is shut down for good (files the agents wrote there are saved first). Your posts, drafts, research and results stay. This can&apos;t be undone.
          </AlertDialog.Description>
          {error && (
            <p className="mt-3 text-sm text-[#B42318]" role="alert">
              {error}
            </p>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <AlertDialog.Close className="inline-flex h-10 items-center rounded-xl border border-[#20212A]/10 bg-white px-4 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA]">
              Keep it running
            </AlertDialog.Close>
            <button
              type="button"
              onClick={end}
              disabled={busy}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#B42318] px-4 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
            >
              {busy && <Loader2 className="size-4 animate-spin" />} End campaign
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
