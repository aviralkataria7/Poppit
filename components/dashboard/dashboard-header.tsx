'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Menu } from '@base-ui/react/menu';
import { Bell, ChevronDown, LogOut, Menu as MenuIcon, Plus, Search, Settings, UserRound } from 'lucide-react';
import { navForPath } from './nav';
import { useSidebar } from './sidebar-context';

type HeaderUser = { name?: string; email?: string; picture?: string };

const menuItem =
  'flex cursor-default items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-[#20212A] outline-none transition-colors select-none data-[highlighted]:bg-[#F4F2F9]';

export function DashboardHeader({ user, campaignName }: { user: HeaderUser; campaignName: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const { setMobileOpen } = useSidebar();
  const [signingOut, setSigningOut] = useState(false);
  const section = navForPath(pathname);
  const displayName = user.name ?? user.email?.split('@')[0] ?? 'You';
  const initial = displayName.charAt(0).toUpperCase();

  async function signOut() {
    setSigningOut(true);
    await fetch('/api/auth/session', { method: 'DELETE' });
    router.replace('/sign-in');
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-30 bg-[#F4F2F9]/80 backdrop-blur-xl">
      <div className="flex h-[76px] items-center gap-3 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-label="Open menu"
          className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#20212A] shadow-sm ring-1 ring-[#20212A]/5 lg:hidden"
        >
          <MenuIcon className="size-5" />
        </button>

        {/* Title */}
        <div key={section.key} className="min-w-0 flex-1 animate-in fade-in slide-in-from-left-1 duration-300">
          <p className="truncate text-xs font-medium text-[#20212A]/45">
            {campaignName} <span className="mx-1 text-[#20212A]/25">/</span> {section.label}
          </p>
          <h1 className="truncate text-xl font-bold tracking-tight text-[#20212A] sm:text-2xl">{section.label}</h1>
        </div>

        {/* Search (visual for now) */}
        <label className="relative hidden w-full max-w-xs items-center md:flex">
          <Search className="pointer-events-none absolute left-3.5 size-4 text-[#20212A]/40" />
          <input
            type="search"
            placeholder="Search posts, agents…"
            className="h-11 w-full rounded-2xl border border-transparent bg-white pl-10 pr-14 text-sm text-[#20212A] shadow-sm ring-1 ring-[#20212A]/5 outline-none transition placeholder:text-[#20212A]/40 focus:border-[#A98BFF] focus:ring-4 focus:ring-[#A98BFF]/15"
          />
          <kbd className="pointer-events-none absolute right-3 rounded-md border border-[#20212A]/10 bg-[#F7F6FA] px-1.5 py-0.5 text-[10px] font-medium text-[#20212A]/50">⌘K</kbd>
        </label>

        <button
          type="button"
          aria-label="Notifications"
          className="relative flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white text-[#20212A]/70 shadow-sm ring-1 ring-[#20212A]/5 transition hover:text-[#20212A] active:scale-95"
        >
          <Bell className="size-5" />
          <span className="absolute right-3 top-3 size-2 rounded-full bg-[#FF7777] ring-2 ring-white" />
        </button>

        <Link
          href="/dashboard/posts/new"
          className="hidden h-11 shrink-0 items-center gap-2 rounded-2xl bg-[#20212A] px-4 text-sm font-semibold text-white shadow-[0_10px_20px_-10px_rgba(32,33,42,0.7)] transition hover:bg-[#33343f] active:scale-[0.98] sm:flex"
        >
          <Plus className="size-4" /> New post
        </Link>

        {/* Profile menu */}
        <Menu.Root>
          <Menu.Trigger className="flex shrink-0 items-center gap-2 rounded-2xl p-1 outline-none transition hover:bg-white focus-visible:ring-4 focus-visible:ring-[#A98BFF]/35 data-[popup-open]:bg-white sm:pr-2.5">
            {user.picture ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.picture} alt="" className="size-9 rounded-xl object-cover" referrerPolicy="no-referrer" />
            ) : (
              <span className="flex size-9 items-center justify-center rounded-xl bg-[#A98BFF] text-sm font-semibold text-white">{initial}</span>
            )}
            <ChevronDown className="hidden size-4 text-[#20212A]/40 sm:block" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner side="bottom" align="end" sideOffset={8} className="z-50 outline-none">
              <Menu.Popup className="w-60 origin-[var(--transform-origin)] rounded-2xl border border-[#20212A]/8 bg-white p-1.5 shadow-[0_24px_60px_-20px_rgba(32,33,42,0.35)] outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
                <div className="px-3 pb-2 pt-2">
                  <p className="truncate text-sm font-semibold text-[#20212A]">{displayName}</p>
                  {user.email && <p className="truncate text-xs text-[#20212A]/50">{user.email}</p>}
                </div>
                <Menu.Separator className="mx-2 my-1 h-px bg-[#20212A]/8" />
                <Menu.LinkItem href="/dashboard/settings" className={menuItem}>
                  <UserRound className="size-4 text-[#20212A]/50" /> Profile
                </Menu.LinkItem>
                <Menu.LinkItem href="/dashboard/settings" className={menuItem}>
                  <Settings className="size-4 text-[#20212A]/50" /> Settings
                </Menu.LinkItem>
                <Menu.Separator className="mx-2 my-1 h-px bg-[#20212A]/8" />
                <Menu.Item onClick={signOut} disabled={signingOut} className={`${menuItem} text-[#d14343] data-[highlighted]:bg-[#FFECEC]`}>
                  <LogOut className="size-4" /> {signingOut ? 'Signing out…' : 'Sign out'}
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </header>
  );
}
