'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Tabs } from '@base-ui/react/tabs';
import {
  Check,
  Contrast,
  Eraser,
  FlipHorizontal2,
  FlipVertical2,
  ImageUpscale,
  Loader2,
  Palette,
  RotateCcw,
  RotateCw,
  Scan,
  Sparkles,
  Type,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { PLATFORM_SIZES, stripEmoji, withTransformation, type ImageOp, type PlatformSize, type TextPosition } from '@/lib/imagekit/transformations';
import type { PostMedia } from '@/lib/posts/types';

// Edit Image: ImageKit transformations on a post image.
//   Instant (previewed live as you change them): resize/crop for a platform, rotate, flip, blur,
//   sharpen, contrast, grayscale, rounded corners, border, background, text overlay.
//   AI (applied on the server, a few seconds to a minute each): remove or change the background,
//   edit with a prompt, extend to a size (generative fill), upscale, retouch, drop shadow.
// Each AI edit becomes the new base image (with undo). "Save" stores the result as a new image
// with its own permanent URL, and the post's preview updates right away.

type Adjustments = {
  size: PlatformSize | null;
  mode: 'crop' | 'pad';
  focus: 'auto' | 'face';
  padColor: string;
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  blur: number;
  sharpen: boolean;
  contrast: boolean;
  grayscale: boolean;
  radius: number;
  borderWidth: number;
  borderColor: string;
  text: string;
  textPosition: TextPosition;
  textSize: number;
  textColor: string;
  textBackground: boolean;
};

const NO_ADJUSTMENTS: Adjustments = {
  size: null,
  mode: 'crop',
  focus: 'auto',
  padColor: '#FFFFFF',
  rotate: 0,
  flipH: false,
  flipV: false,
  blur: 0,
  sharpen: false,
  contrast: false,
  grayscale: false,
  radius: 0,
  borderWidth: 0,
  borderColor: '#FFFFFF',
  text: '',
  textPosition: 'bottom',
  textSize: 56,
  textColor: '#FFFFFF',
  textBackground: true,
};

/** The instant operations for the current adjustments, in a sensible order. */
function opsFor(a: Adjustments): ImageOp[] {
  const ops: ImageOp[] = [];
  if (a.size) {
    const { width, height } = PLATFORM_SIZES[a.size];
    ops.push({ type: 'resize', width, height, mode: a.mode, focus: a.focus, background: a.padColor });
  }
  if (a.rotate) ops.push({ type: 'rotate', degrees: a.rotate });
  if (a.flipH || a.flipV) ops.push({ type: 'flip', direction: a.flipH && a.flipV ? 'h_v' : a.flipH ? 'h' : 'v' });
  if (a.blur > 0) ops.push({ type: 'blur', amount: a.blur });
  if (a.sharpen) ops.push({ type: 'sharpen' });
  if (a.contrast) ops.push({ type: 'contrast' });
  if (a.grayscale) ops.push({ type: 'grayscale' });
  if (a.radius > 0) ops.push({ type: 'radius', amount: a.radius >= 100 ? 'max' : a.radius });
  if (a.borderWidth > 0) ops.push({ type: 'border', width: a.borderWidth, color: a.borderColor });
  if (stripEmoji(a.text)) ops.push({ type: 'add_text', text: a.text, position: a.textPosition, size: a.textSize, color: a.textColor, background: a.textBackground ? '#00000099' : null });
  return ops;
}

async function transform(imageUrl: string, ops: ImageOp[], name: string): Promise<PostMedia> {
  const res = await fetch('/api/media/transform', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageUrl, ops, name }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.media) throw new Error(typeof data?.error === 'string' ? data.error : 'The edit failed.');
  return data.media as PostMedia;
}

export function ImageEditor({ media, onClose, onSaved }: { media: PostMedia | null; onClose: () => void; onSaved: (media: PostMedia) => void }) {
  return (
    <Dialog.Root open={!!media} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-[#14151B]/60 backdrop-blur-sm transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup className="fixed inset-2 z-50 flex flex-col overflow-hidden rounded-[24px] bg-white shadow-2xl outline-none transition-[opacity,scale] duration-200 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 sm:inset-6">
          {media && <EditorBody key={media.url} initial={media} onClose={onClose} onSaved={onSaved} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function EditorBody({ initial, onClose, onSaved }: { initial: PostMedia; onClose: () => void; onSaved: (media: PostMedia) => void }) {
  const [base, setBase] = useState(initial);
  const [history, setHistory] = useState<PostMedia[]>([]);
  const [adjust, setAdjust] = useState<Adjustments>(NO_ADJUSTMENTS);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const ops = useMemo(() => opsFor(adjust), [adjust]);
  // Sliders change quickly: wait a moment before asking ImageKit for a new preview.
  const [previewOps, setPreviewOps] = useState<ImageOp[]>([]);
  useEffect(() => {
    const timer = setTimeout(() => setPreviewOps(ops), 300);
    return () => clearTimeout(timer);
  }, [ops]);
  let previewUrl = base.url;
  let opsError: string | null = null;
  try {
    previewUrl = withTransformation(base.url, previewOps);
  } catch (e) {
    opsError = e instanceof Error ? e.message : 'Invalid edit';
  }
  useEffect(() => {
    setLoading(true);
    setFailed(false);
  }, [previewUrl]);

  const set = <K extends keyof Adjustments>(key: K, value: Adjustments[K]) => setAdjust((a) => ({ ...a, [key]: value }));
  const name = initial.name.replace(/\.[a-z0-9]+$/i, '');

  /** Runs an AI edit (with the current adjustments applied first); the result becomes the new base. */
  const runAi = async (label: string, op: ImageOp) => {
    setBusy(label);
    setError(null);
    try {
      const next = await transform(base.url, [...ops, op], `${name}-${op.type}`);
      setHistory((h) => [...h, base]);
      setBase(next);
      setAdjust(NO_ADJUSTMENTS);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The edit failed.');
    } finally {
      setBusy(null);
    }
  };

  const undo = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setHistory((h) => h.slice(0, -1));
    setBase(previous);
    setAdjust(NO_ADJUSTMENTS);
  };

  const save = async () => {
    if (ops.length === 0) {
      onSaved(base);
      return;
    }
    setBusy('Saving');
    setError(null);
    try {
      onSaved(await transform(base.url, ops, `${name}-edited`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Saving failed.');
    } finally {
      setBusy(null);
    }
  };

  const changed = ops.length > 0 || base.url !== initial.url;

  return (
    <>
      <div className="flex items-center gap-3 border-b border-[#20212A]/[0.06] px-4 py-3">
        <Wand2 className="size-5 text-[#E89B00]" />
        <div className="min-w-0 flex-1">
          <Dialog.Title className="text-sm font-bold text-[#20212A]">Edit image</Dialog.Title>
          <Dialog.Description className="truncate text-xs text-[#20212A]/50">ImageKit transformations · adjustments preview instantly, AI edits take a few seconds</Dialog.Description>
        </div>
        <button
          type="button"
          onClick={undo}
          disabled={!history.length || !!busy}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-[#20212A]/65 transition hover:bg-[#F4F2F9] disabled:opacity-35"
        >
          <Undo2 className="size-4" /> Undo AI edit
        </button>
        <Dialog.Close className="flex size-9 items-center justify-center rounded-xl text-[#20212A]/55 transition hover:bg-[#F4F2F9] hover:text-[#20212A]" aria-label="Close">
          <X className="size-4" />
        </Dialog.Close>
      </div>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* Preview, on a checkerboard so transparency shows. */}
        <div className="relative flex min-h-[280px] items-center justify-center overflow-hidden bg-[#F4F2F9] bg-[linear-gradient(45deg,#E9E6F2_25%,transparent_25%),linear-gradient(-45deg,#E9E6F2_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#E9E6F2_75%),linear-gradient(-45deg,transparent_75%,#E9E6F2_75%)] bg-[length:24px_24px] bg-[position:0_0,0_12px,12px_-12px,-12px_0] p-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- ImageKit transformation URL */}
          <img
            key={previewUrl}
            src={previewUrl}
            alt="Edited preview"
            onLoad={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setFailed(true);
            }}
            className={cn('max-h-full max-w-full rounded-lg object-contain shadow-[0_18px_40px_-20px_rgba(32,33,42,0.5)] transition-opacity', (loading || busy) && 'opacity-60')}
          />
          {(loading || busy) && (
            <span className="absolute inset-x-0 top-4 mx-auto flex w-fit items-center gap-2 rounded-full bg-white/95 px-3 py-1.5 text-xs font-semibold text-[#20212A] shadow">
              <Loader2 className="size-3.5 animate-spin text-[#E89B00]" /> {busy ? `${busy}…` : 'Updating preview…'}
            </span>
          )}
          {(failed || opsError) && !busy && (
            <span className="absolute inset-x-4 bottom-4 rounded-xl bg-[#FFF4F4] px-3 py-2 text-center text-xs text-[#B42318]">
              {opsError ?? 'ImageKit couldn’t render this preview. Try different settings.'}
            </span>
          )}
        </div>

        <div className="flex min-h-0 flex-col border-l border-[#20212A]/[0.06]">
          <Tabs.Root defaultValue="ai" className="flex min-h-0 flex-1 flex-col">
            <Tabs.List className="relative z-0 mx-4 mt-4 flex gap-1 rounded-2xl bg-[#F4F2F9] p-1">
              {[
                { v: 'ai', label: 'AI', Icon: Sparkles },
                { v: 'size', label: 'Size', Icon: Scan },
                { v: 'adjust', label: 'Adjust', Icon: Contrast },
                { v: 'text', label: 'Text', Icon: Type },
              ].map(({ v, label, Icon }) => (
                <Tabs.Tab key={v} value={v} className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl text-sm font-medium text-[#20212A]/55 outline-none transition-colors data-[active]:font-semibold data-[active]:text-[#E89B00]">
                  <Icon className="size-4" /> {label}
                </Tabs.Tab>
              ))}
              <Tabs.Indicator className="absolute left-[var(--active-tab-left)] top-[var(--active-tab-top)] -z-10 h-[var(--active-tab-height)] w-[var(--active-tab-width)] rounded-xl bg-white shadow-sm ring-1 ring-[#20212A]/5 transition-all duration-300" />
            </Tabs.List>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <Tabs.Panel value="ai" className="space-y-3 outline-none">
                <div className="grid grid-cols-2 gap-2">
                  <AiButton icon={<Eraser className="size-4" />} label="Remove background" busy={busy} onClick={() => runAi('Removing background', { type: 'remove_background' })} />
                  <AiButton icon={<ImageUpscale className="size-4" />} label="Upscale" busy={busy} onClick={() => runAi('Upscaling', { type: 'upscale' })} />
                  <AiButton icon={<Wand2 className="size-4" />} label="Retouch" busy={busy} onClick={() => runAi('Retouching', { type: 'retouch' })} />
                  <AiButton icon={<Palette className="size-4" />} label="Drop shadow" busy={busy} onClick={() => runAi('Adding shadow', { type: 'drop_shadow' })} />
                </div>
                <PromptAction
                  title="Change background"
                  placeholder="e.g. a sunny beach at golden hour"
                  busy={busy}
                  onRun={(prompt) => runAi('Changing background', { type: 'change_background', prompt })}
                />
                <PromptAction title="Edit with a prompt" placeholder="e.g. make the sky blue, add steam to the cup" busy={busy} onRun={(prompt) => runAi('Editing', { type: 'edit', prompt })} />
                <FillAction busy={busy} onRun={(size, prompt) => runAi('Extending', { type: 'generative_fill', width: PLATFORM_SIZES[size].width, height: PLATFORM_SIZES[size].height, prompt })} />
                <p className="text-[11px] text-[#20212A]/45">AI edits are applied to the image (with your adjustments) and saved as a new version. Undo goes back one step.</p>
              </Tabs.Panel>

              <Tabs.Panel value="size" className="space-y-4 outline-none">
                <Field label="Size for">
                  <div className="grid grid-cols-2 gap-2">
                    <Chip active={adjust.size === null} onClick={() => set('size', null)}>Original</Chip>
                    {(Object.keys(PLATFORM_SIZES) as PlatformSize[]).map((key) => (
                      <Chip key={key} active={adjust.size === key} onClick={() => set('size', key)}>
                        {PLATFORM_SIZES[key].label}
                        <span className="block text-[10px] font-normal opacity-60">{PLATFORM_SIZES[key].width}×{PLATFORM_SIZES[key].height}</span>
                      </Chip>
                    ))}
                  </div>
                </Field>
                {adjust.size && (
                  <>
                    <Field label="Fit">
                      <div className="flex gap-2">
                        <Chip active={adjust.mode === 'crop'} onClick={() => set('mode', 'crop')}>Smart crop</Chip>
                        <Chip active={adjust.mode === 'pad'} onClick={() => set('mode', 'pad')}>Fit with padding</Chip>
                      </div>
                    </Field>
                    {adjust.mode === 'crop' ? (
                      <Field label="Keep in frame">
                        <div className="flex gap-2">
                          <Chip active={adjust.focus === 'auto'} onClick={() => set('focus', 'auto')}>Main subject</Chip>
                          <Chip active={adjust.focus === 'face'} onClick={() => set('focus', 'face')}>Faces</Chip>
                        </div>
                      </Field>
                    ) : (
                      <ColorField label="Padding color" value={adjust.padColor} onChange={(v) => set('padColor', v)} />
                    )}
                  </>
                )}
              </Tabs.Panel>

              <Tabs.Panel value="adjust" className="space-y-4 outline-none">
                <Field label="Rotate & flip">
                  <div className="flex flex-wrap gap-2">
                    <IconChip label="Rotate left" onClick={() => set('rotate', (((adjust.rotate + 270) % 360) as Adjustments['rotate']))}>
                      <RotateCcw className="size-4" />
                    </IconChip>
                    <IconChip label="Rotate right" onClick={() => set('rotate', (((adjust.rotate + 90) % 360) as Adjustments['rotate']))}>
                      <RotateCw className="size-4" />
                    </IconChip>
                    <IconChip label="Flip horizontally" active={adjust.flipH} onClick={() => set('flipH', !adjust.flipH)}>
                      <FlipHorizontal2 className="size-4" />
                    </IconChip>
                    <IconChip label="Flip vertically" active={adjust.flipV} onClick={() => set('flipV', !adjust.flipV)}>
                      <FlipVertical2 className="size-4" />
                    </IconChip>
                  </div>
                </Field>
                <Field label="Effects">
                  <div className="flex flex-wrap gap-2">
                    <Chip active={adjust.sharpen} onClick={() => set('sharpen', !adjust.sharpen)}>Sharpen</Chip>
                    <Chip active={adjust.contrast} onClick={() => set('contrast', !adjust.contrast)}>Contrast</Chip>
                    <Chip active={adjust.grayscale} onClick={() => set('grayscale', !adjust.grayscale)}>Black &amp; white</Chip>
                  </div>
                </Field>
                <Slider label="Blur" value={adjust.blur} max={50} onChange={(v) => set('blur', v)} />
                <Slider label="Rounded corners" value={adjust.radius} max={100} suffix={adjust.radius >= 100 ? 'Round' : `${adjust.radius}px`} onChange={(v) => set('radius', v)} />
                <Slider label="Border" value={adjust.borderWidth} max={60} suffix={`${adjust.borderWidth}px`} onChange={(v) => set('borderWidth', v)} />
                {adjust.borderWidth > 0 && <ColorField label="Border color" value={adjust.borderColor} onChange={(v) => set('borderColor', v)} />}
              </Tabs.Panel>

              <Tabs.Panel value="text" className="space-y-4 outline-none">
                <Field label="Text on the image">
                  <input
                    value={adjust.text}
                    maxLength={120}
                    onChange={(e) => set('text', e.target.value)}
                    placeholder="e.g. Launch day: 20% off"
                    className="h-10 w-full rounded-xl bg-[#F7F6FA] px-3 text-sm outline-none ring-1 ring-[#20212A]/[0.06] focus:bg-white focus:ring-2 focus:ring-[#E89B00]/40"
                  />
                  {stripEmoji(adjust.text) !== adjust.text.trim() && adjust.text.trim() && (
                    <p className="mt-1.5 text-[11px] text-[#B87A00]">Emoji can’t be drawn on images, so they’re left out.</p>
                  )}
                </Field>
                <Field label="Position">
                  <div className="flex gap-2">
                    {(['top', 'center', 'bottom'] as const).map((p) => (
                      <Chip key={p} active={adjust.textPosition === p} onClick={() => set('textPosition', p)}>
                        {p[0].toUpperCase() + p.slice(1)}
                      </Chip>
                    ))}
                  </div>
                </Field>
                <Slider label="Size" value={adjust.textSize} min={16} max={160} suffix={`${adjust.textSize}px`} onChange={(v) => set('textSize', v)} />
                <ColorField label="Text color" value={adjust.textColor} onChange={(v) => set('textColor', v)} />
                <label className="flex items-center gap-2 text-sm text-[#20212A]/75">
                  <input type="checkbox" checked={adjust.textBackground} onChange={(e) => set('textBackground', e.target.checked)} className="size-4 accent-[#E89B00]" />
                  Dark box behind the text (easier to read)
                </label>
              </Tabs.Panel>
            </div>
          </Tabs.Root>

          <div className="border-t border-[#20212A]/[0.06] p-4">
            {error && (
              <p className="mb-2 text-xs text-[#B42318]" role="alert">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAdjust(NO_ADJUSTMENTS)}
                disabled={ops.length === 0 || !!busy}
                className="inline-flex h-10 items-center rounded-xl border border-[#20212A]/10 bg-white px-3.5 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA] disabled:opacity-40"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={save}
                disabled={!changed || !!busy || !!opsError}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#20212A] px-4 text-sm font-semibold text-white transition hover:bg-[#33343f] active:scale-[0.98] disabled:opacity-40"
              >
                {busy === 'Saving' ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Save image
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-semibold text-[#20212A]/60">{label}</p>
      {children}
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'rounded-xl px-3 py-2 text-left text-xs font-semibold ring-1 transition',
        active ? 'bg-[#FFF4D9] text-[#B87A00] ring-[#E89B00]' : 'bg-white text-[#20212A]/70 ring-[#20212A]/10 hover:ring-[#20212A]/25',
      )}
    >
      {children}
    </button>
  );
}

function IconChip({ label, active = false, onClick, children }: { label: string; active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cn('flex size-10 items-center justify-center rounded-xl ring-1 transition', active ? 'bg-[#FFF4D9] text-[#B87A00] ring-[#E89B00]' : 'bg-white text-[#20212A]/70 ring-[#20212A]/10 hover:ring-[#20212A]/25')}
    >
      {children}
    </button>
  );
}

function Slider({ label, value, min = 0, max, suffix, onChange }: { label: string; value: number; min?: number; max: number; suffix?: string; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="mb-1.5 flex justify-between text-xs font-semibold text-[#20212A]/60">
        {label}
        <span className="tabular-nums font-medium text-[#20212A]/45">{suffix ?? value}</span>
      </span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[#E89B00]" />
    </label>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-xs font-semibold text-[#20212A]/60">
      {label}
      <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} className="h-8 w-14 cursor-pointer rounded-lg border border-[#20212A]/10 bg-white" />
    </label>
  );
}

function AiButton({ icon, label, busy, onClick }: { icon: ReactNode; label: string; busy: string | null; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!!busy}
      className="flex items-center gap-2 rounded-xl bg-white p-2.5 text-left text-xs font-semibold text-[#20212A] ring-1 ring-[#20212A]/10 transition hover:ring-[#E89B00] disabled:opacity-40"
    >
      <span className="flex size-7 items-center justify-center rounded-lg bg-[#FFF4D9] text-[#E89B00]">{icon}</span>
      {label}
    </button>
  );
}

function PromptAction({ title, placeholder, busy, onRun }: { title: string; placeholder: string; busy: string | null; onRun: (prompt: string) => void }) {
  const [prompt, setPrompt] = useState('');
  return (
    <form
      className="rounded-2xl bg-[#FAF9FD] p-3 ring-1 ring-[#20212A]/[0.05]"
      onSubmit={(e) => {
        e.preventDefault();
        if (prompt.trim()) onRun(prompt.trim());
      }}
    >
      <p className="mb-1.5 text-xs font-semibold text-[#20212A]/70">{title}</p>
      <div className="flex gap-2">
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={placeholder}
          maxLength={300}
          className="h-9 min-w-0 flex-1 rounded-xl bg-white px-3 text-sm outline-none ring-1 ring-[#20212A]/10 focus:ring-2 focus:ring-[#E89B00]/40"
        />
        <button type="submit" disabled={!prompt.trim() || !!busy} className="inline-flex h-9 items-center rounded-xl bg-[#E89B00] px-3 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-40">
          Apply
        </button>
      </div>
    </form>
  );
}

function FillAction({ busy, onRun }: { busy: string | null; onRun: (size: PlatformSize, prompt: string | null) => void }) {
  const [size, setSize] = useState<PlatformSize>('story');
  const [prompt, setPrompt] = useState('');
  return (
    <div className="rounded-2xl bg-[#FAF9FD] p-3 ring-1 ring-[#20212A]/[0.05]">
      <p className="mb-1.5 text-xs font-semibold text-[#20212A]/70">Extend to a size (generative fill)</p>
      <select
        value={size}
        onChange={(e) => setSize(e.target.value as PlatformSize)}
        className="h-9 w-full rounded-xl bg-white px-2.5 text-sm outline-none ring-1 ring-[#20212A]/10 focus:ring-2 focus:ring-[#E89B00]/40"
      >
        {(Object.keys(PLATFORM_SIZES) as PlatformSize[]).map((key) => (
          <option key={key} value={key}>
            {PLATFORM_SIZES[key].label} ({PLATFORM_SIZES[key].width}×{PLATFORM_SIZES[key].height})
          </option>
        ))}
      </select>
      <div className="mt-2 flex gap-2">
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="What to fill with (optional)"
          maxLength={300}
          className="h-9 min-w-0 flex-1 rounded-xl bg-white px-3 text-sm outline-none ring-1 ring-[#20212A]/10 focus:ring-2 focus:ring-[#E89B00]/40"
        />
        <button type="button" onClick={() => onRun(size, prompt.trim() || null)} disabled={!!busy} className="inline-flex h-9 items-center rounded-xl bg-[#E89B00] px-3 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-40">
          Apply
        </button>
      </div>
    </div>
  );
}
