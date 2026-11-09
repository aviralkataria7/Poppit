'use client';

import { useId, useRef, useState, useTransition } from 'react';
import Image from 'next/image';
import { ArrowLeft, ArrowRight, Check, ImageUp, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Office } from '@/lib/offices';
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

function Stepper({ step }: { step: 1 | 2 }) {
  const steps = ['Campaign details', 'Choose your office'];
  return (
    <ol className="flex items-center gap-3 text-sm">
      {steps.map((label, i) => {
        const n = i + 1;
        const done = step > n;
        const active = step === n;
        return (
          <li key={label} className="flex items-center gap-3">
            {i > 0 && <span className={cn('h-0.5 w-8 rounded-full transition-colors sm:w-14', step > i ? 'bg-[#20212A]' : 'bg-[#20212A]/15')} />}
            <span className="flex items-center gap-2" aria-current={active ? 'step' : undefined}>
              <span
                className={cn(
                  'flex size-7 items-center justify-center rounded-full text-xs font-semibold transition-colors',
                  done || active ? 'bg-[#20212A] text-white' : 'bg-[#20212A]/10 text-[#20212A]/50'
                )}
              >
                {done ? <Check className="size-4" /> : n}
              </span>
              <span className={cn('hidden font-medium sm:inline', active ? 'text-[#20212A]' : 'text-[#20212A]/50')}>{label}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function CreateCampaignWizard({ offices }: { offices: Office[] }) {
  const ids = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<CampaignIcon>({ type: 'preset', key: 'rocket' });
  const [upload, setUpload] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [officeId, setOfficeId] = useState<string | null>(null);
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

  function goNext(e?: React.FormEvent) {
    e?.preventDefault();
    if (nameValid) setStep(2);
  }

  function submit() {
    if (!officeId) return;
    setError(null);
    startTransition(async () => {
      const result = await createCampaign({ name: trimmed, icon, officeId });
      if (result?.error) setError(result.error);
    });
  }

  const selectedOffice = offices.find((o) => o.id === officeId);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-[#A98BFF]">Step {step} of 2</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-[#20212A] sm:text-4xl">
            {step === 1 ? 'Create your campaign' : 'Pick an AI agent office'}
          </h1>
          <p className="mt-2 text-[#20212A]/60">
            {step === 1 ? 'Give it a name and an icon so your team can spot it.' : 'This is where your AI agents will work on your campaign.'}
          </p>
        </div>
        <Stepper step={step} />
      </div>

      <div className="rounded-3xl border border-white/80 bg-white/70 p-5 shadow-[0_20px_60px_-30px_rgba(32,33,42,0.25)] backdrop-blur-xl sm:p-8">
        {step === 1 ? (
          <form key="step-1" onSubmit={goNext} className="grid animate-in fade-in slide-in-from-left-4 gap-8 duration-300 lg:grid-cols-[1fr_280px]">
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

            <div className="flex justify-end border-t border-[#20212A]/8 pt-6 lg:col-span-2">
              <PrimaryButton type="submit" disabled={!nameValid} className="flex w-full items-center justify-center gap-2 sm:w-44">
                Next <ArrowRight className="size-4" />
              </PrimaryButton>
            </div>
          </form>
        ) : (
          <div key="step-2" className="flex animate-in flex-col gap-6 fade-in slide-in-from-right-4 duration-300">
            <div className="flex items-center gap-3 rounded-2xl bg-[#20212A]/[0.03] p-3">
              <CampaignIconView icon={icon} size={40} />
              <div className="min-w-0">
                <p className="truncate font-semibold text-[#20212A]">{trimmed}</p>
                <p className="text-xs text-[#20212A]/50">{selectedOffice ? selectedOffice.name : 'No office selected yet'}</p>
              </div>
              <button type="button" onClick={() => setStep(1)} className="ml-auto rounded-lg px-3 py-1.5 text-sm font-medium text-[#20212A]/60 transition hover:bg-white hover:text-[#20212A]">
                Edit
              </button>
            </div>

            {offices.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-[#20212A]/15 p-10 text-center text-[#20212A]/50">
                No offices available yet. Add images to <code>public/offices</code>.
              </p>
            ) : (
              <div role="radiogroup" aria-label="AI agent office" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {offices.map((office, i) => {
                  const selected = office.id === officeId;
                  return (
                    <button
                      key={office.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      title={office.name}
                      onClick={() => setOfficeId(office.id)}
                      className={cn(
                        'group relative overflow-hidden rounded-2xl bg-white text-left shadow-[0_10px_30px_-18px_rgba(32,33,42,0.4)] ring-1 ring-[#20212A]/8 transition outline-none focus-visible:ring-4 focus-visible:ring-[#A98BFF]/50',
                        selected ? 'ring-[3px] ring-[#20212A]' : 'hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-20px_rgba(32,33,42,0.5)]'
                      )}
                    >
                      <div className="relative aspect-[16/10] overflow-hidden">
                        {/* Skeleton shown until the image paints over it */}
                        <div aria-hidden className="absolute inset-0 animate-pulse bg-gradient-to-br from-[#A98BFF]/15 via-[#20212A]/5 to-[#FFCB69]/20" />
                        <Image
                          src={office.src}
                          alt=""
                          fill
                          sizes="(min-width: 1024px) 320px, (min-width: 640px) 45vw, 90vw"
                          priority={i < 3}
                          className="object-cover transition duration-500 group-hover:scale-[1.04]"
                        />
                        <span
                          className={cn(
                            'absolute right-3 top-3 flex size-7 items-center justify-center rounded-full border-2 transition',
                            selected ? 'border-[#20212A] bg-[#20212A] text-white' : 'border-white bg-white/50 text-transparent backdrop-blur'
                          )}
                        >
                          <Check className="size-4" />
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 px-4 py-3">
                        <span className="truncate font-semibold text-[#20212A]">{office.name}</span>
                        {selected && <span className="shrink-0 rounded-full bg-[#A98BFF]/15 px-2 py-0.5 text-xs font-medium text-[#6a4fd6]">Selected</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            <FormError>{error}</FormError>

            <div className="flex flex-col-reverse gap-3 border-t border-[#20212A]/8 pt-6 sm:flex-row sm:justify-between">
              <SecondaryButton type="button" onClick={() => setStep(1)} disabled={pending} className="sm:w-36">
                <ArrowLeft className="size-4" /> Back
              </SecondaryButton>
              <PrimaryButton type="button" onClick={submit} disabled={!officeId || pending} className="flex items-center justify-center gap-2 sm:w-52">
                {pending ? 'Creating campaign…' : <>Create Campaign <Check className="size-4" /></>}
              </PrimaryButton>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
