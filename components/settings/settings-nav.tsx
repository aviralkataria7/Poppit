'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

// The Settings tabs.
const TABS = [
  { href: '/dashboard/settings/profile', label: 'Profile' },
  { href: '/dashboard/settings/campaigns', label: 'Campaigns' },
  { href: '/dashboard/settings/brand', label: 'Brand' },
  { href: '/dashboard/settings/integrations', label: 'Integrations' },
  { href: '/dashboard/settings/billing', label: 'Plan & billing' },
];

export function SettingsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Settings" className="flex w-full gap-1 overflow-x-auto rounded-2xl bg-white p-1 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04] sm:w-fit">
      {TABS.map((t) => {
        const active = pathname === t.href || pathname.startsWith(t.href + '/');
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'inline-flex h-9 shrink-0 items-center rounded-xl px-3.5 text-sm font-medium transition',
              active ? 'bg-[#F4F2F9] text-[#20212A] shadow-sm ring-1 ring-[#20212A]/5' : 'text-[#20212A]/55 hover:text-[#20212A]',
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export const settingsCard = 'rounded-[28px] bg-white p-5 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04] sm:p-6';
export const settingsInput =
  'w-full rounded-xl bg-[#F7F6FA] px-3.5 text-sm text-[#20212A] outline-none ring-1 ring-[#20212A]/[0.06] transition placeholder:text-[#20212A]/35 focus:bg-white focus:ring-2 focus:ring-[#7C5CFF]/40 disabled:opacity-60';
export const primaryButton =
  'inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#20212A] px-4 text-sm font-semibold text-white transition hover:bg-[#33343f] active:scale-[0.98] disabled:opacity-40';
export const secondaryButton =
  'inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[#20212A]/10 bg-white px-4 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA] disabled:opacity-40';
export const dangerButton =
  'inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#B42318] px-4 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40';
