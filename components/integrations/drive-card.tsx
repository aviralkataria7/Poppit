'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DriveStatus } from '@/lib/drive/auth';
import { DriveIcon } from '@/components/drive/drive-button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

// Settings → Integrations: Google Drive. Lets Poppit use the raw videos, images and audio the user
// picks from their Drive (only those: the drive.file permission), without copying them into Poppit.

export function DriveCard({ status, notice }: { status: DriveStatus; notice: { ok: boolean; text: string } | null }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const disconnect = async () => {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/drive', { method: 'DELETE' }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError('Couldn’t disconnect Google Drive. Please try again.');
    router.refresh();
  };

  return (
    <section className="rounded-[28px] bg-white p-5 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04] sm:p-6" aria-labelledby="drive-title">
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex size-11 items-center justify-center rounded-2xl bg-[#EAF2FF]">
          <DriveIcon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="drive-title" className="font-semibold text-[#20212A]">Google Drive</h2>
          <p className="mt-0.5 text-sm text-[#20212A]/55">Use raw videos, images and audio straight from your Drive. Poppit only sees the files you pick, and never copies them.</p>
        </div>
        {status.connected ? (
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E2F7EE] px-2.5 py-1 text-xs font-semibold text-[#147A58]">
              <CheckCircle2 className="size-3.5" /> {status.email ?? 'Connected'}
            </span>
            <button type="button" onClick={() => setAsking(true)} disabled={busy} className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-[#20212A]/60 ring-1 ring-[#20212A]/10 hover:text-[#B42318] disabled:opacity-50">
              {busy && <Loader2 className="size-3.5 animate-spin" />} Disconnect
            </button>
          </div>
        ) : status.configured ? (
          <a href="/api/drive/connect" className="inline-flex h-10 items-center gap-2 rounded-2xl bg-[#20212A] px-4 text-sm font-semibold text-white hover:bg-[#33343f]">
            Connect Google Drive
          </a>
        ) : (
          <span className="rounded-full bg-[#20212A]/[0.05] px-2.5 py-1 text-xs font-semibold text-[#20212A]/50">Not set up on the server</span>
        )}
      </div>
      {notice && <p role="status" className={cn('mt-4 rounded-xl px-3 py-2 text-sm', notice.ok ? 'bg-[#E2F7EE] text-[#147A58]' : 'bg-[#FFF4F4] text-[#B42318]')}>{notice.text}</p>}
      {status.connected && !status.pickerReady && (
        <p className="mt-4 rounded-xl bg-[#FFF8E6] px-3 py-2 text-xs text-[#8A5A00]">Picking files needs the Google Picker key on the server (GOOGLE_PICKER_API_KEY). Until then, paste Drive links instead.</p>
      )}
      {error && <p role="alert" className="mt-4 rounded-xl bg-[#FFF4F4] px-3 py-2 text-sm text-[#B42318]">{error}</p>}
      <p className="mt-4 text-xs text-[#20212A]/45">Without connecting, you can still paste links to files shared as “Anyone with the link”.</p>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Disconnect Google Drive?"
        description="Poppit loses access to the Drive files you picked. Videos that use them can’t be rendered again until you reconnect. Your files stay in your Drive."
        confirmLabel="Disconnect"
        onConfirm={() => {
          setAsking(false);
          void disconnect();
        }}
      />
    </section>
  );
}
