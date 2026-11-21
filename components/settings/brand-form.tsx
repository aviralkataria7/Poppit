'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Globe, Loader2, Plus, Sparkles, Upload, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BRAND_CATEGORIES, BRAND_FIELDS, brandColors, type Brand } from '@/lib/brand';
import type { BrandImport } from '@/lib/brand-import';
import { primaryButton, secondaryButton, settingsCard, settingsInput } from './settings-nav';

// Settings → Brand: the campaign's brand profile. Every agent reads it, so requests can be short.
// "Import from website" reads the brand's site and fills in what it can (text, category, links,
// logo, colours); the user reviews it and saves.

const ALL_KEYS = ['category', 'website', 'logoUrl', 'colors', ...BRAND_FIELDS.map((f) => f.key)] as const;

export function BrandForm({ campaignId, campaignName, initial }: { campaignId: string; campaignName: string; initial: Brand }) {
  const [brand, setBrand] = useState<Brand>(initial);
  const [saved, setSaved] = useState<Brand>(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [site, setSite] = useState(initial.website ?? '');
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  /** Uploads an SVG logo; its colours fill in the palette if there's none yet. */
  const uploadLogo = async (file: File) => {
    setLogoError(null);
    if (!/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml') return setLogoError('Only SVG logos can be uploaded.');
    if (file.size > 500_000) return setLogoError('That SVG is too large (500 KB max).');
    setUploading(true);
    const body = new FormData();
    body.append('file', file);
    const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/brand/logo`, { method: 'POST', body }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setUploading(false);
    if (!res?.ok || typeof data?.logoUrl !== 'string') return setLogoError(typeof data?.error === 'string' ? data.error : 'Could not upload the logo.');
    setBrand((b) => ({ ...b, logoUrl: data.logoUrl, ...(!brandColors(b).length && data.colors?.length ? { colors: data.colors.join(', ') } : {}) }));
  };

  const changed = ALL_KEYS.some((k) => (brand[k] ?? '') !== (saved[k] ?? ''));
  const filled = BRAND_FIELDS.filter((f) => brand[f.key]?.trim()).length + (brand.category ? 1 : 0);
  const colors = brandColors(brand);
  const set = (patch: Brand) => setBrand((b) => ({ ...b, ...patch }));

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

  const importSite = async () => {
    setImporting(true);
    setImportNote(null);
    const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/brand/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: site }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as (BrandImport & { error?: string }) | null;
    setImporting(false);
    if (!res?.ok || !data?.suggestions) return setImportNote({ ok: false, text: data?.error ?? 'That website couldn’t be read. Please try again.' });
    // Fill only what's empty: anything the user already wrote stays.
    setBrand((b) => {
      const next = { ...b };
      for (const k of ALL_KEYS) {
        const v = data.suggestions[k];
        if (v && !b[k]?.trim()) next[k] = v;
      }
      return next;
    });
    if (data.suggestions.website) setSite(data.suggestions.website);
    const parts = [
      `Read ${data.site.title ? `“${data.site.title}”` : 'the website'}.`,
      data.found.logo ? 'Found the logo.' : 'No logo found.',
      data.found.colors ? `${data.found.colors} brand colour${data.found.colors === 1 ? '' : 's'}.` : '',
      'Empty fields were filled in; anything you had written is unchanged. Review and save.',
      data.found.note ?? '',
    ].filter(Boolean);
    setImportNote({ ok: true, text: parts.join(' ') });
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
          {filled} of {BRAND_FIELDS.length + 1} filled
        </span>
      </div>

      {/* Brand basics: website (with import), category, logo and colours. */}
      <div className="mt-5 grid gap-4 rounded-2xl bg-[#FAF9FD] p-4 ring-1 ring-[#20212A]/[0.05] sm:p-5">
        <div className="grid gap-1.5">
          <span className="flex items-baseline justify-between gap-2">
            <label htmlFor="brand-website" className="text-sm font-semibold text-[#20212A]">
              Website
            </label>
            <span className="text-xs text-[#20212A]/40">Import fills in the profile, logo and colours from it.</span>
          </span>
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-0 flex-1">
              <Globe className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#20212A]/35" />
              <input
                id="brand-website"
                type="url"
                inputMode="url"
                value={site}
                onChange={(e) => {
                  setSite(e.target.value);
                  set({ website: e.target.value.trim() ? (/^https?:\/\//i.test(e.target.value.trim()) ? e.target.value.trim() : `https://${e.target.value.trim()}`) : undefined });
                }}
                placeholder="akmg.com"
                className={cn(settingsInput, 'h-11 pl-9')}
              />
            </div>
            <button type="button" onClick={importSite} disabled={importing || site.trim().length < 3} className={cn(secondaryButton, 'h-11')}>
              {importing ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} {importing ? 'Reading the website…' : 'Import from website'}
            </button>
          </div>
          {importNote && (
            <p role="status" className={cn('rounded-xl px-3 py-2 text-sm', importNote.ok ? 'bg-[#E2F7EE] text-[#147A58]' : 'bg-[#FFF4F4] text-[#B42318]')}>
              {importNote.text}
            </p>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <label className="grid gap-1.5">
            <span className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-[#20212A]">Category</span>
              <span className="text-xs text-[#20212A]/40">What kind of account this is.</span>
            </span>
            <select value={brand.category ?? ''} onChange={(e) => set({ category: e.target.value || undefined })} className={cn(settingsInput, 'h-11')}>
              <option value="">Choose a category…</option>
              {BRAND_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-1.5">
            <span className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-[#20212A]">Logo and colours</span>
              <span className="text-xs text-[#20212A]/40">Logo: SVG only. Used for images.</span>
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileRef}
                type="file"
                accept=".svg,image/svg+xml"
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void uploadLogo(f);
                }}
              />
              {brand.logoUrl ? (
                <span className="relative flex size-11 items-center justify-center overflow-hidden rounded-xl bg-white ring-1 ring-[#20212A]/[0.08]">
                  {/* eslint-disable-next-line @next/next/no-img-element -- remote brand logo */}
                  <img src={brand.logoUrl} alt="Brand logo" className="size-full object-contain p-1" />
                  <button type="button" onClick={() => set({ logoUrl: undefined })} aria-label="Remove logo" className="absolute -right-0 -top-0 flex size-4 items-center justify-center rounded-bl-md bg-[#20212A]/70 text-white">
                    <X className="size-3" />
                  </button>
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-semibold text-[#20212A]/70 ring-1 ring-[#20212A]/[0.1] transition hover:text-[#20212A] disabled:opacity-50"
              >
                {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />} {brand.logoUrl ? 'Replace' : 'Upload SVG'}
              </button>
              {colors.map((c) => (
                <span key={c} className="group relative" title={c}>
                  <span className="block size-8 rounded-full ring-2 ring-white shadow-[0_0_0_1px_rgba(32,33,42,0.12)]" style={{ background: c }} />
                  <button
                    type="button"
                    onClick={() => set({ colors: colors.filter((x) => x !== c).join(', ') || undefined })}
                    aria-label={`Remove colour ${c}`}
                    className="absolute -right-1 -top-1 hidden size-4 items-center justify-center rounded-full bg-[#20212A] text-white group-hover:flex group-focus-within:flex"
                  >
                    <X className="size-2.5" />
                  </button>
                </span>
              ))}
              {colors.length < 6 && <AddColorButton onPick={(c) => !colors.includes(c) && set({ colors: [...colors, c].join(', ') })} />}
              {colors.length === 0 && <span className="text-xs text-[#20212A]/40">No colours yet</span>}
            </div>
            {logoError && (
              <p role="alert" className="text-xs text-[#B42318]">
                {logoError}
              </p>
            )}
          </div>
        </div>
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
        {changed && !saving && <span className="text-xs text-[#B87A00]">Unsaved changes</span>}
        {message && (
          <span role="status" className={cn('text-sm', message.ok ? 'text-[#1FA97A]' : 'text-[#B42318]')}>
            {message.text}
          </span>
        )}
      </div>
    </section>
  );
}

/**
 * "+": opens the browser's colour picker and adds the colour once the user has picked it (the
 * native change event fires when the picker closes, not while dragging).
 */
function AddColorButton({ onPick }: { onPick: (hex: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const pick = useRef(onPick);
  useEffect(() => {
    pick.current = onPick;
  }, [onPick]);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const done = () => pick.current(el.value.toUpperCase());
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, []);
  return (
    <label title="Add a colour" className="relative flex size-8 cursor-pointer items-center justify-center rounded-full bg-white text-[#20212A]/60 ring-1 ring-dashed ring-[#20212A]/20 transition hover:text-[#20212A]">
      <Plus className="size-4" />
      <input ref={input} type="color" defaultValue="#7C5CFF" aria-label="Add a brand colour" className="absolute inset-0 size-full cursor-pointer opacity-0" />
    </label>
  );
}
