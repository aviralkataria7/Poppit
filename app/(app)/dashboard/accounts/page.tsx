import type { Metadata } from 'next';
import Link from 'next/link';
import { CheckCircle2, Plug } from 'lucide-react';
import { requireUser } from '@/lib/session';
import { listDirectAccounts } from '@/lib/social/store';
import { socialMeta } from '@/components/integrations/social-platforms';

export const metadata: Metadata = { title: 'Accounts · Poppit' };

/** The YouTube and Instagram accounts posts go to. Connecting and disconnecting is in Settings → Integrations. */
export default async function AccountsPage() {
  const user = await requireUser();
  const direct = await listDirectAccounts(user.uid);
  return (
    <div className="space-y-6">
      {direct.length > 0 && (
        <section className="rounded-[28px] bg-white p-5 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04] sm:p-6" aria-labelledby="direct-accounts">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 id="direct-accounts" className="font-semibold text-[#20212A]">
              Connected accounts
            </h2>
            <span className="text-sm text-[#20212A]/45">Posts publish here directly.</span>
            <Link href="/dashboard/settings/integrations" className="ml-auto text-sm font-semibold text-[#7C5CFF] hover:underline">
              Manage
            </Link>
          </div>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {direct.map((a) => {
              const meta = socialMeta(a.platform);
              return (
                <li key={a.id} className="flex items-center gap-3 rounded-2xl bg-[#FAF9FD] p-3 ring-1 ring-[#20212A]/[0.05]">
                  <span className="flex size-10 items-center justify-center rounded-xl" style={{ background: meta.tint, color: meta.color }}>
                    <meta.Icon className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-[#20212A]">{a.label}</span>
                    <span className="text-xs text-[#20212A]/50">{meta.label}</span>
                  </span>
                  <CheckCircle2 className="size-4 text-[#1FA97A]" aria-label="Connected" />
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {direct.length === 0 && (
        <section className="flex flex-col items-center rounded-[28px] bg-white px-6 py-16 text-center shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04]">
          <span className="flex size-14 items-center justify-center rounded-2xl bg-[#E2F7EE] text-[#1FA97A]">
            <Plug className="size-6" />
          </span>
          <p className="mt-4 font-semibold text-[#20212A]">No accounts connected yet</p>
          <p className="mt-1 max-w-md text-sm text-[#20212A]/50">Connect YouTube and Instagram so Poppit can publish your posts, read their numbers and answer comments.</p>
          <Link href="/dashboard/settings/integrations" className="mt-6 inline-flex h-11 items-center gap-2 rounded-2xl bg-[#20212A] px-5 text-sm font-semibold text-white transition hover:bg-[#33343f]">
            <Plug className="size-4" /> Connect accounts
          </Link>
        </section>
      )}
    </div>
  );
}
