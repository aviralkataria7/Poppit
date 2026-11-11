'use client';

import { useState } from 'react';
import { Check, Loader2, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BRAND_FIELDS, type Brand } from '@/lib/brand';
import { primaryButton, settingsCard, settingsInput } from './settings-nav';

// Settings → Brand: the campaign's brand profile. Every agent reads it, so requests can be short.

export function BrandForm({ campaignId, campaignName, initial }: { campaignId: string; campaignName: string; initial: Brand }) {
  const [brand, setBrand] = useState<Brand>(initial);
  const [saved, setSaved] = useState<Brand>(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const changed = BRAND_FIELDS.some((f) => (brand[f.key] ?? '') !== (saved[f.key] ?? ''));
  const filled = BRAND_FIELDS.filter((f) => brand[f.key]?.trim()).length;

  const save = async () => {
    setSaving(true);
    setMessage(null);
    const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/brand`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(brand),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setSaving(false);
    if (!res?.ok) return setMessage({ ok: false, text: typeof data?.error === 'string' ? data.error : 'Could not save. Please try again.' });
    setSaved(data.brand ?? brand);
    setBrand(data.brand ?? brand);
    setMessage({ ok: true, text: 'Saved. The agents use it from their next message or task.' });
  };

  return (
    <section className={settingsCard} aria-labelledby="brand-title">
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex size-11 items-center justify-center rounded-2xl bg-[#FFECEC] text-[#FF5C5C]">
          <Sparkles className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="brand-title" className="font-semibold text-[#20212A]">
            Brand profile <span className="font-normal text-[#20212A]/45">· {campaignName}</span>
          </h2>
          <p className="mt-0.5 max-w-2xl text-sm text-[#20212A]/55">Every agent reads this before it writes, researches or schedules, so you don’t have to repeat it in each request. Fill in what you know; leave the rest empty.</p>
        </div>
        <span className="rounded-full bg-[#F4F2F9] px-2.5 py-1 text-xs font-semibold text-[#20212A]/60">
          {filled} of {BRAND_FIELDS.length} filled
        </span>
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-2">
        {BRAND_FIELDS.map((f) => (
          <label key={f.key} className={cn('grid gap-1.5', f.rows >= 3 && 'md:col-span-2')}>
            <span className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-[#20212A]">{f.label}</span>
              <span className="text-xs text-[#20212A]/40">{f.hint}</span>
            </span>
            <textarea
              id={`brand-${f.key}`}
              rows={f.rows}
              maxLength={f.max}
              value={brand[f.key] ?? ''}
              placeholder={f.placeholder}
              onChange={(e) => setBrand((b) => ({ ...b, [f.key]: e.target.value }))}
              className={cn(settingsInput, 'resize-y py-2.5 leading-relaxed')}
            />
          </label>
        ))}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={saving || !changed} className={primaryButton}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Save brand profile
        </button>
        {message && (
          <span role="status" className={cn('text-sm', message.ok ? 'text-[#1FA97A]' : 'text-[#B42318]')}>
            {message.text}
          </span>
        )}
      </div>
    </section>
  );
}
