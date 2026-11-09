'use client';

import { useOptimistic, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Menu } from '@base-ui/react/menu';
import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CampaignIconView, type CampaignIcon } from '@/components/campaign/campaign-icons';
import { switchCampaign } from '@/app/(app)/actions';

export type CampaignSummary = { id: string; name: string; icon: CampaignIcon };

export function CampaignSwitcher({
  campaigns,
  activeId,
  expanded,
}: {
  campaigns: CampaignSummary[];
  activeId: string;
  expanded: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [optimisticId, setOptimisticId] = useOptimistic(activeId);
  const active = campaigns.find((c) => c.id === optimisticId) ?? campaigns[0];

  function select(id: string) {
    if (id === optimisticId) return;
    startTransition(async () => {
      setOptimisticId(id);
      const res = await switchCampaign(id);
      if (res.ok) router.refresh();
    });
  }

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label={`Current campaign: ${active.name}. Switch campaign`}
        className={cn(
          'group/switch flex w-full items-center gap-3 rounded-2xl p-1.5 text-left outline-none transition-colors duration-200',
          'hover:bg-[#F4F2F9] focus-visible:ring-4 focus-visible:ring-[#A98BFF]/35 data-[popup-open]:bg-[#F4F2F9]',
          expanded && 'border border-[#20212A]/8 bg-[#FAF9FD]'
        )}
      >
        <span className={cn('relative transition-transform duration-200 group-hover/switch:scale-105', pending && 'animate-pulse')}>
          <CampaignIconView icon={active.icon} size={40} className="shadow-[0_6px_14px_-6px_rgba(32,33,42,0.45)]" />
        </span>
        <span className={cn('min-w-0 flex-1 transition-[opacity,transform] duration-200', expanded ? 'opacity-100' : 'pointer-events-none -translate-x-1 opacity-0')}>
          <span className="block text-[11px] font-medium uppercase tracking-wider text-[#20212A]/45">Campaign</span>
          <span className="block truncate text-sm font-semibold text-[#20212A]">{active.name}</span>
        </span>
        <ChevronsUpDown className={cn('size-4 shrink-0 text-[#20212A]/40 transition-opacity duration-200', expanded ? 'opacity-100' : 'opacity-0')} />
      </Menu.Trigger>

      <Menu.Portal>
        <Menu.Positioner side={expanded ? 'bottom' : 'right'} align="start" sideOffset={10} className="z-50 outline-none">
          <Menu.Popup className="w-72 origin-[var(--transform-origin)] rounded-2xl border border-[#20212A]/8 bg-white p-1.5 shadow-[0_24px_60px_-20px_rgba(32,33,42,0.35)] outline-none transition-[opacity,scale] duration-150 ease-out data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
            <Menu.Group>
              <Menu.GroupLabel className="px-3 pb-1.5 pt-2 text-[11px] font-medium uppercase tracking-wider text-[#20212A]/45">
                Your campaigns
              </Menu.GroupLabel>
              <div className="max-h-72 overflow-y-auto">
                {campaigns.map((c) => {
                  const selected = c.id === optimisticId;
                  return (
                    <Menu.Item
                      key={c.id}
                      onClick={() => select(c.id)}
                      className="flex cursor-default items-center gap-3 rounded-xl px-2.5 py-2 text-sm text-[#20212A] outline-none transition-colors select-none data-[highlighted]:bg-[#F4F2F9]"
                    >
                      <CampaignIconView icon={c.icon} size={32} />
                      <span className={cn('min-w-0 flex-1 truncate', selected && 'font-semibold')}>{c.name}</span>
                      {selected && <Check className="size-4 shrink-0 text-[#7C5CFF]" />}
                    </Menu.Item>
                  );
                })}
              </div>
            </Menu.Group>
            <Menu.Separator className="mx-2 my-1.5 h-px bg-[#20212A]/8" />
            <Menu.LinkItem
              href="/campaigns/new"
              className="flex items-center gap-3 rounded-xl px-2.5 py-2 text-sm font-medium text-[#20212A] outline-none transition-colors select-none data-[highlighted]:bg-[#F4F2F9]"
            >
              <span className="flex size-8 items-center justify-center rounded-[9px] border-2 border-dashed border-[#20212A]/20 text-[#20212A]/60">
                <Plus className="size-4" />
              </span>
              Create new campaign
            </Menu.LinkItem>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
