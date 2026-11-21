'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, Pencil, Power, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CampaignIconView, PRESET_ICONS, type CampaignIcon } from '@/components/campaign/campaign-icons';
import { switchCampaign } from '@/app/(app)/actions';
import { dangerButton, primaryButton, secondaryButton, settingsCard, settingsInput } from './settings-nav';

// Settings → Campaigns: every campaign in one place. Rename it, change its icon or office, open
// it, end it (saves its files and shuts down its computer) or delete it with all of its data.

type CampaignRow = { id: string; name: string; icon: CampaignIcon; officeId: string; createdAt: number; status: 'active' | 'ending' | 'ended' };

const STATUS = {
  active: { label: 'Active', className: 'bg-[#E2F7EE] text-[#1FA97A]' },
  ending: { label: 'Ending…', className: 'bg-[#FFF4D9] text-[#B87A00]' },
  ended: { label: 'Ended', className: 'bg-[#20212A]/[0.06] text-[#20212A]/55' },
} as const;

export function CampaignsSettings({ campaigns, activeId, offices }: { campaigns: CampaignRow[]; activeId: string | null; offices: { id: string; name: string }[] }) {
  return (
    <section className={settingsCard} aria-labelledby="campaigns-title">
      <h2 id="campaigns-title" className="font-semibold text-[#20212A]">Campaigns</h2>
      <p className="mt-0.5 text-sm text-[#20212A]/50">
        {campaigns.length} campaign{campaigns.length === 1 ? '' : 's'}. Each has its own posts, AI team work, brand profile and browser.
      </p>
      <ul className="mt-5 grid gap-3">
        {campaigns.map((c) => (
          <CampaignItem key={c.id} campaign={c} active={c.id === activeId} offices={offices} />
        ))}
      </ul>
    </section>
  );
}

function CampaignItem({ campaign, active, offices }: { campaign: CampaignRow; active: boolean; offices: { id: string; name: string }[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [name, setName] = useState(campaign.name);
  const [icon, setIcon] = useState<CampaignIcon>(campaign.icon);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const call = async (what: string, url: string, init: RequestInit, after?: () => void) => {
    setBusy(what);
    setError(null);
    const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(null);
    if (!res?.ok) return setError(typeof data?.error === 'string' ? data.error : 'Something went wrong. Please try again.');
    after?.();
    router.refresh();
  };

  return (
    <li className="rounded-2xl bg-[#FAF9FD] p-4 ring-1 ring-[#20212A]/[0.05]">
      <div className="flex flex-wrap items-center gap-3">
        <CampaignIconView icon={mode === 'edit' ? icon : campaign.icon} size={44} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-[#20212A]">
            <span className="truncate">{campaign.name}</span>
            <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', STATUS[campaign.status].className)}>{STATUS[campaign.status].label}</span>
            {active && <span className="rounded-full bg-[#EFEAFF] px-2 py-0.5 text-[11px] font-semibold text-[#7C5CFF]">Open now</span>}
          </p>
          <p className="text-xs text-[#20212A]/50">
            created {new Date(campaign.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}
          </p>
        </div>
        {mode === 'view' && (
          <div className="flex flex-wrap gap-2">
            {!active && campaign.status !== 'ended' && (
              <button type="button" className={secondaryButton} disabled={!!busy} onClick={async () => (await switchCampaign(campaign.id)).ok && router.push('/dashboard')}>
                Open
              </button>
            )}
            <button type="button" className={secondaryButton} onClick={() => setMode('edit')} aria-label={`Edit ${campaign.name}`}>
              <Pencil className="size-4" /> Edit
            </button>
            {campaign.status === 'active' && (
              <button
                type="button"
                className={secondaryButton}
                disabled={!!busy}
                onClick={() => call('end', `/api/campaigns/${encodeURIComponent(campaign.id)}/end`, { method: 'POST', body: '{}' })}
                title="Stops its work, saves its files and shuts down its computer"
              >
                {busy === 'end' ? <Loader2 className="size-4 animate-spin" /> : <Power className="size-4" />} End
              </button>
            )}
            <button type="button" className={cn(secondaryButton, 'text-[#B42318]')} onClick={() => setMode('delete')} aria-label={`Delete ${campaign.name}`}>
              <Trash2 className="size-4" />
            </button>
          </div>
        )}
      </div>

      {mode === 'edit' && (
        <div className="mt-4 grid gap-4">
          <label className="grid gap-1.5">
            <span className="text-sm font-semibold text-[#20212A]">Name</span>
            <input id={`campaign-name-${campaign.id}`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={cn(settingsInput, 'h-11')} />
          </label>
          <div className="grid gap-1.5">
            <span className="text-sm font-semibold text-[#20212A]">Icon</span>
            <div className="flex flex-wrap gap-2">
              {PRESET_ICONS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  aria-label={p.label}
                  aria-pressed={icon.type === 'preset' && icon.key === p.key}
                  onClick={() => setIcon({ type: 'preset', key: p.key })}
                  className={cn('rounded-2xl p-1 ring-2 transition', icon.type === 'preset' && icon.key === p.key ? 'ring-[#20212A]' : 'ring-transparent hover:ring-[#20212A]/15')}
                >
                  <CampaignIconView icon={{ type: 'preset', key: p.key }} size={32} />
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className={primaryButton}
              disabled={!!busy || name.trim().length < 2}
              onClick={() =>
                call('save', `/api/campaigns/${encodeURIComponent(campaign.id)}`, { method: 'PATCH', body: JSON.stringify({ name: name.trim(), icon }) }, () => setMode('view'))
              }
            >
              {busy === 'save' ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Save
            </button>
            <button type="button" className={secondaryButton} onClick={() => (setMode('view'), setName(campaign.name), setIcon(campaign.icon))}>
              <X className="size-4" /> Cancel
            </button>
          </div>
        </div>
      )}

      {mode === 'delete' && (
        <div className="mt-4 grid max-w-lg gap-2 rounded-2xl bg-[#FFF4F4] p-4">
          <p className="text-sm text-[#20212A]/75">
            Deletes <strong>{campaign.name}</strong> with its posts, AI team work, chats, drafts, files and browser. Scheduled posts won’t be published. This can’t be undone.
          </p>
          <label htmlFor={`delete-${campaign.id}`} className="text-sm text-[#20212A]">
            Type the campaign name to confirm
          </label>
          <input id={`delete-${campaign.id}`} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" className={cn(settingsInput, 'h-11 bg-white')} />
          <div className="flex gap-2">
            <button
              type="button"
              className={dangerButton}
              disabled={confirm.trim() !== campaign.name.trim() || !!busy}
              onClick={() => call('delete', `/api/campaigns/${encodeURIComponent(campaign.id)}`, { method: 'DELETE', body: JSON.stringify({ confirm }) })}
            >
              {busy === 'delete' ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />} Delete campaign
            </button>
            <button type="button" className={secondaryButton} onClick={() => (setMode('view'), setConfirm(''))}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm text-[#B42318]">
          {error}
        </p>
      )}
    </li>
  );
}
