'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Loader2, Plug } from 'lucide-react';
import { cn } from '@/lib/utils';
import { socialMeta } from './social-platforms';

// Settings → Integrations: connect Instagram and YouTube directly (each platform's own
// sign-in and API). Posts to these accounts publish at their time.

type Row = { platform: 'youtube' | 'instagram'; configured: boolean; account: { label: string; connectedAt: number } | null };

const NOTES: Record<Row['platform'], string> = {
  instagram: 'Business or Creator account. Images, carousels and Reels.',
  youtube: 'Videos and Shorts on your channel.',
};

export function DirectAccountsCard({ rows, notice }: { rows: Row[]; notice: { ok: boolean; text: string } | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  // The notice comes from the address (?connected= / ?error=); clear it so a reload doesn't show it again.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!['connected', 'error', 'detail'].some((k) => url.searchParams.has(k))) return;
    ['connected', 'error', 'detail'].forEach((k) => url.searchParams.delete(k));
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }, []);

  const disconnect = async (p: Row['platform']) => {
    setBusy(p);
    await fetch(`/api/social/${p}`, { method: 'DELETE' }).catch(() => null);
    setBusy(null);
    router.refresh();
  };

  return (
    <section className="rounded-[28px] bg-white p-5 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04] sm:p-6" aria-labelledby="direct-title">
      <div className="flex items-start gap-3">
        <span className="flex size-11 items-center justify-center rounded-2xl bg-[#E2F7EE] text-[#1FA97A]">
          <Plug className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="direct-title" className="font-semibold text-[#20212A]">Connect your accounts</h2>
          <p className="mt-0.5 text-sm text-[#20212A]/55">Sign in to each platform and Poppit publishes there directly. No other service needed.</p>
        </div>
      </div>
      {notice && (
        <p role="status" className={cn('mt-4 rounded-xl px-3 py-2 text-sm', notice.ok ? 'bg-[#E2F7EE] text-[#147A58]' : 'bg-[#FFF4F4] text-[#B42318]')}>
          {notice.text}
        </p>
      )}
      <ul className="mt-5 grid gap-3">
        {rows.map((r) => {
          const meta = socialMeta(r.platform);
          return (
            <li key={r.platform} className="flex flex-wrap items-center gap-3 rounded-2xl bg-[#FAF9FD] p-4 ring-1 ring-[#20212A]/[0.05]">
              <span className="flex size-10 items-center justify-center rounded-xl" style={{ background: meta.tint, color: meta.color }}>
                <meta.Icon className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-semibold text-[#20212A]">
                  {meta.label}
                  {r.account && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#E2F7EE] px-2 py-0.5 text-[11px] font-semibold text-[#1FA97A]">
                      <CheckCircle2 className="size-3" /> {r.account.label}
                    </span>
                  )}
                </p>
                <p className="text-xs text-[#20212A]/50">{r.configured ? NOTES[r.platform] : 'Not set up yet: add this platform’s app keys to the server (see .env.example).'}</p>
              </div>
              {r.account ? (
                <button
                  type="button"
                  onClick={() => disconnect(r.platform)}
                  disabled={busy === r.platform}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#20212A]/10 bg-white px-4 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA] disabled:opacity-50"
                >
                  {busy === r.platform && <Loader2 className="size-4 animate-spin" />} Disconnect
                </button>
              ) : (
                <a
                  href={r.configured ? `/api/social/${r.platform}/connect` : undefined}
                  aria-disabled={!r.configured}
                  className={cn('inline-flex h-10 items-center rounded-xl bg-[#20212A] px-4 text-sm font-semibold text-white transition hover:bg-[#33343f]', !r.configured && 'pointer-events-none opacity-40')}
                >
                  Connect {meta.label}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
