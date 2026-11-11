'use client';

import { useId, useRef, useState, useTransition } from 'react';
import Image from 'next/image';
import { ArrowLeft, ArrowRight, Check, ImageUp, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { createCampaign } from '@/app/campaigns/new/actions';
import { CampaignIconView, PRESET_ICONS, type CampaignIcon } from '@/components/campaign/campaign-icons';
import { FormError, PrimaryButton, SecondaryButton } from '@/components/auth/auth-ui';

const NAME_MAX = 60;

// Resize an uploaded image to a 256×256 square (center crop) and return a data URL.
async function toIconDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('unreadable'));
      el.src = url;
    });
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    const webp = canvas.toDataURL('image/webp', 0.85);
    return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function CreateCampaignWizard() {
  const ids = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<CampaignIcon>({ type: 'preset', key: 'rocket' });
  const [upload, setUpload] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const trimmed = name.trim();
  const nameValid = trimmed.length >= 2 && trimmed.length <= NAME_MAX;

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    if (!file.type.startsWith('image/')) return setUploadError('Please choose an image file.');
    if (file.size > 5 * 1024 * 1024) return setUploadError('Image must be smaller than 5 MB.');
    try {
      const dataUrl = await toIconDataUrl(file);
      setUpload(dataUrl);
      setIcon({ type: 'upload', dataUrl });
    } catch {
      setUploadError("We couldn't read that image. Try a PNG or JPG.");
    }
  }

  function removeUpload() {
    setUpload(null);
    setIcon({ type: 'preset', key: 'rocket' });
  }

  // One step: every campaign works in the same AI agent office.
  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!nameValid || pending) return;
    setError(null);
    startTransition(async () => {
      const result = await createCampaign({ name: trimmed, icon });
      if (result?.error) setError(result.error);
    });
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-[#20212A] sm:text-4xl">Create your campaign</h1>
        <p className="mt-2 text-[#20212A]/60">Give it a name and an icon so your team can spot it.</p>
      </div>

      <div className="rounded-3xl border border-white/80 bg-white/70 p-5 shadow-[0_20px_60px_-30px_rgba(32,33,42,0.25)] backdrop-blur-xl sm:p-8">
        {(
          <form onSubmit={submit} className="grid animate-in fade-in slide-in-from-left-4 gap-8 duration-300 lg:grid-cols-[1fr_280px]">
            <div className="flex flex-col gap-7">
              {/* Name */}
              <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between">
                  <label htmlFor={`${ids}-name`} className="text-sm font-medium text-[#20212A]">Campaign name</label>
                  <span className={cn('text-xs tabular-nums', name.length > NAME_MAX - 10 ? 'text-[#FF7777]' : 'text-[#20212A]/40')}>
                    {name.length}/{NAME_MAX}
                  </span>
                </div>
                <input
                  id={`${ids}-name`}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={NAME_MAX}
                  autoFocus
                  autoComplete="off"
                  placeholder="e.g. Summer Launch 2026"
                  className="h-12 w-full rounded-xl border border-[#20212A]/12 bg-white/85 px-4 text-[15px] text-[#20212A] outline-none transition placeholder:text-[#20212A]/35 hover:border-[#20212A]/25 focus:border-[#A98BFF] focus:ring-4 focus:ring-[#A98BFF]/20"
                />
              </div>

              {/* Icon */}
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-3 text-sm font-medium text-[#20212A]">Campaign icon</legend>
                <div role="radiogroup" aria-label="Campaign icon" className="grid grid-cols-6 gap-2.5 sm:grid-cols-9">
                  {PRESET_ICONS.map((p) => {
                    const selected = icon.type === 'preset' && icon.key === p.key;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={p.label}
                        title={p.label}
                        onClick={() => setIcon({ type: 'preset', key: p.key })}
                        className={cn(
                          'flex aspect-square items-center justify-center rounded-2xl transition outline-none focus-visible:ring-4 focus-visible:ring-[#A98BFF]/40',
                          selected ? 'bg-white shadow-sm ring-2 ring-[#20212A]' : 'hover:bg-white/80'
                        )}
                      >
                        <CampaignIconView icon={{ type: 'preset', key: p.key }} size={36} />
                      </button>
                    );
                  })}
                  {upload ? (
                    <div className="relative">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={icon.type === 'upload'}
                        aria-label="Your uploaded icon"
                        onClick={() => setIcon({ type: 'upload', dataUrl: upload })}
                        className={cn(
                          'flex aspect-square w-full items-center justify-center rounded-2xl transition outline-none focus-visible:ring-4 focus-visible:ring-[#A98BFF]/40',
                          icon.type === 'upload' ? 'bg-white shadow-sm ring-2 ring-[#20212A]' : 'hover:bg-white/80'
                        )}
                      >
                        <CampaignIconView icon={{ type: 'upload', dataUrl: upload }} size={36} />
                      </button>
                      <button
                        type="button"
                        onClick={removeUpload}
                        aria-label="Remove uploaded icon"
                        className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-[#20212A] text-white shadow"
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    aria-label="Upload a custom icon"
                    title="Upload a custom icon"
                    className="flex aspect-square flex-col items-center justify-center gap-0.5 rounded-2xl border-2 border-dashed border-[#20212A]/20 text-[#20212A]/50 transition outline-none hover:border-[#A98BFF] hover:text-[#A98BFF] focus-visible:ring-4 focus-visible:ring-[#A98BFF]/40"
                  >
                    <ImageUp className="size-5" />
                    <span className="text-[10px] font-medium">{upload ? 'Replace' : 'Upload'}</span>
                  </button>
                  <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={handleFile} />
                </div>
                <p className="text-xs text-[#20212A]/45">Upload a PNG, JPG, WebP or SVG up to 5 MB. We&apos;ll crop it to a square.</p>
                <FormError>{uploadError}</FormError>
              </fieldset>
            </div>

            {/* Live preview */}
            <aside className="flex flex-col gap-3">
              <p className="text-sm font-medium text-[#20212A]">Preview</p>
              <div className="flex flex-1 flex-col items-center justify-center gap-4 rounded-2xl border border-[#20212A]/8 bg-gradient-to-br from-[#A98BFF]/15 via-white to-[#FFCB69]/20 p-6 text-center">
                <CampaignIconView icon={icon} size={88} className="shadow-[0_16px_30px_-12px_rgba(32,33,42,0.4)]" />
                <div className="w-full">
                  <p className={cn('truncate text-lg font-bold', trimmed ? 'text-[#20212A]' : 'text-[#20212A]/35')}>
                    {trimmed || 'Untitled campaign'}
                  </p>
                  <p className="mt-1 text-xs text-[#20212A]/50">Campaign</p>
                </div>
              </div>
            </aside>

            <div className="lg:col-span-2">
              <FormError>{error}</FormError>
            </div>
            <div className="flex justify-end border-t border-[#20212A]/8 pt-6 lg:col-span-2">
              <PrimaryButton type="submit" disabled={!nameValid || pending} className="flex w-full items-center justify-center gap-2 sm:w-52">
                {pending ? 'Creating campaign…' : <>Create Campaign <Check className="size-4" /></>}
              </PrimaryButton>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
