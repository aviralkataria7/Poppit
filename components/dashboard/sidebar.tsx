'use client';

import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { Tooltip } from '@base-ui/react/tooltip';
import { PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Logo } from '@/components/brand/logo';
import { MAIN_NAV, SETTINGS_NAV, navForPath, type NavItem } from './nav';
import { useSidebar } from './sidebar-context';
import { CampaignSwitcher, type CampaignSummary } from './campaign-switcher';

const EASE = 'ease-[cubic-bezier(0.22,1,0.36,1)]';

function NavLink({ item, active, expanded }: { item: NavItem; active: boolean; expanded: boolean }) {
  const { Icon } = item;
  const link = (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      aria-label={expanded ? undefined : item.label}
      className={cn(
        'group/nav relative flex h-12 items-center gap-3 rounded-2xl px-1.5 outline-none transition-colors duration-200',
        'focus-visible:ring-4 focus-visible:ring-[#A98BFF]/35',
        active ? 'bg-[#F4F2F9]' : 'hover:bg-[#F7F6FA]'
      )}
    >
      <span
        className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl transition-all duration-300', EASE, active ? 'scale-100 shadow-[0_8px_18px_-8px_var(--c)]' : 'group-hover/nav:scale-105')}
        style={{ '--c': item.color, background: active ? item.color : item.tint, color: active ? '#fff' : item.color } as React.CSSProperties}
      >
        <Icon className="size-[19px]" strokeWidth={2.2} />
      </span>
      <span
        className={cn(
          'truncate text-[15px] transition-[opacity,transform] duration-200',
          active ? 'font-semibold text-[#20212A]' : 'font-medium text-[#20212A]/65 group-hover/nav:text-[#20212A]',
          expanded ? 'translate-x-0 opacity-100 delay-75' : 'pointer-events-none -translate-x-2 opacity-0'
        )}
      >
        {item.label}
      </span>
      {active && expanded && <span className="ml-auto mr-2 size-1.5 rounded-full" style={{ background: item.color }} />}
    </Link>
  );

  return (
    <Tooltip.Root disabled={expanded}>
      <Tooltip.Trigger delay={150} render={link} />
      <Tooltip.Portal>
        <Tooltip.Positioner side="right" sideOffset={14} className="z-50">
          <Tooltip.Popup className="origin-[var(--transform-origin)] rounded-lg bg-[#20212A] px-2.5 py-1.5 text-xs font-medium text-white shadow-lg transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
            {item.label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function SidebarPanel({ campaigns, activeId, expanded, onClose }: { campaigns: CampaignSummary[]; activeId: string; expanded: boolean; onClose?: () => void }) {
  const pathname = usePathname();
  const current = navForPath(pathname);
  const { toggle } = useSidebar();

  return (
    <Tooltip.Provider>
      <nav aria-label="Main" className="flex h-full flex-col gap-1 rounded-[28px] bg-white p-3 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04]">
        {/* Logo */}
        <div className="relative mb-3 flex h-12 items-center px-1">
          <Link href="/dashboard" aria-label="Poppit home" className="relative flex h-10 items-center outline-none">
            <Image
              src="/brand/icon.svg"
              alt=""
              width={40}
              height={40}
              unoptimized
              priority
              className={cn('absolute left-0 transition-[opacity,transform] duration-300', EASE, expanded ? 'scale-75 opacity-0' : 'scale-100 opacity-100')}
            />
            <span className={cn('transition-[opacity,transform] duration-300', EASE, expanded ? 'translate-x-0 opacity-100' : 'pointer-events-none -translate-x-3 opacity-0')}>
              <Logo height={34} priority />
            </span>
          </Link>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close menu" className="ml-auto flex size-9 items-center justify-center rounded-xl text-[#20212A]/50 hover:bg-[#F4F2F9] hover:text-[#20212A]">
              <X className="size-5" />
            </button>
          )}
        </div>

        <CampaignSwitcher campaigns={campaigns} activeId={activeId} expanded={expanded} />

        <div className="mx-2 my-3 h-px bg-[#20212A]/[0.06]" />
        <p className={cn('mb-1 px-3 text-[11px] font-medium uppercase tracking-wider text-[#20212A]/40 transition-opacity duration-200', expanded ? 'opacity-100' : 'opacity-0')} aria-hidden={!expanded}>
          Menu
        </p>

        <div className="flex flex-col gap-1">
          {MAIN_NAV.map((item) => (
            <NavLink key={item.key} item={item} active={current.key === item.key} expanded={expanded} />
          ))}
        </div>

        <div className="mt-auto flex flex-col gap-1 pt-3">
          <NavLink item={SETTINGS_NAV} active={current.key === SETTINGS_NAV.key} expanded={expanded} />
          {!onClose && (
            <button
              type="button"
              onClick={toggle}
              aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
              title={`${expanded ? 'Collapse' : 'Expand'} sidebar (⌘B)`}
              className="flex h-11 items-center gap-3 rounded-2xl px-1.5 text-[#20212A]/45 outline-none transition-colors hover:bg-[#F7F6FA] hover:text-[#20212A] focus-visible:ring-4 focus-visible:ring-[#A98BFF]/35"
            >
              <span className="flex size-10 shrink-0 items-center justify-center">
                {expanded ? <PanelLeftClose className="size-5" /> : <PanelLeftOpen className="size-5" />}
              </span>
              <span className={cn('text-sm font-medium transition-opacity duration-200', expanded ? 'opacity-100 delay-75' : 'opacity-0')}>Collapse</span>
            </button>
          )}
        </div>
      </nav>
    </Tooltip.Provider>
  );
}

export function Sidebar({ campaigns, activeId }: { campaigns: CampaignSummary[]; activeId: string }) {
  const { expanded, mobileOpen, setMobileOpen } = useSidebar();

  return (
    <>
      {/* Desktop: sticky, collapsible */}
      <aside
        className={cn('sticky top-0 hidden h-dvh shrink-0 p-3 transition-[width] duration-300 lg:block', EASE, expanded ? 'w-[272px]' : 'w-[92px]')}
      >
        <SidebarPanel campaigns={campaigns} activeId={activeId} expanded={expanded} />
      </aside>

      {/* Mobile: slide-in drawer */}
      <div className={cn('fixed inset-0 z-40 lg:hidden', mobileOpen ? 'pointer-events-auto' : 'pointer-events-none')} aria-hidden={!mobileOpen}>
        <div
          onClick={() => setMobileOpen(false)}
          className={cn('absolute inset-0 bg-[#20212A]/30 backdrop-blur-[2px] transition-opacity duration-300', mobileOpen ? 'opacity-100' : 'opacity-0')}
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
          className={cn('absolute inset-y-0 left-0 w-[280px] max-w-[85vw] p-3 transition-transform duration-300', EASE, mobileOpen ? 'translate-x-0' : '-translate-x-full')}
          onKeyDown={(e) => e.key === 'Escape' && setMobileOpen(false)}
        >
          {mobileOpen && <SidebarPanel campaigns={campaigns} activeId={activeId} expanded onClose={() => setMobileOpen(false)} />}
        </div>
      </div>
    </>
  );
}
