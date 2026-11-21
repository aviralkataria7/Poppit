'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Lightbulb, Link2, Loader2, Play, Sparkles, Upload, X } from 'lucide-react';
import type { Inspiration } from '@/lib/video/inspiration';
import { cn } from '@/lib/utils';
import { thumbnail, videoPoster, videoPreviewSrc } from '@/lib/imagekit/transformations';
import type { VideoFormat } from '@/lib/video/storyboard';
import { card } from '@/components/posts/platforms';
import { IMAGE_ACCEPT, VIDEO_ACCEPT, uploadStudioFile, type StudioMedia } from './upload';
import { DriveButton } from '@/components/drive/drive-button';
import { driveThumb, isDriveUrl } from '@/lib/drive/links';

// Make a video: the user describes it and picks the images and clips to use; the Video Editor
// writes the storyboard, which opens in the studio to edit before anything renders.

const FORMATS: { key: VideoFormat; label: string; hint: string }[] = [
  { key: 'vertical', label: 'Vertical 9:16', hint: 'Reels, Shorts' },
  { key: 'square', label: 'Square 1:1', hint: 'Feed' },
  { key: 'landscape', label: 'Landscape 16:9', hint: 'YouTube' },
];
const MAX_PICKED = 8;

export function VideoBriefForm({ media: initialMedia, preselected }: { media: StudioMedia[]; preselected: string[] }) {
  const router = useRouter();
  const [media, setMedia] = useState(initialMedia);
  const [brief, setBrief] = useState('');
  const [format, setFormat] = useState<VideoFormat>('vertical');
  const [platform, setPlatform] = useState<'instagram' | 'youtube'>('instagram');
  const [picked, setPicked] = useState<string[]>(preselected);
  const [uploading, setUploading] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<{ message: string; needsKeys?: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [inspiration, setInspiration] = useState<Inspiration | null>(null);

  const toggle = (url: string) => setPicked((p) => (p.includes(url) ? p.filter((u) => u !== url) : p.length >= MAX_PICKED ? p : [...p, url]));

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(files).slice(0, MAX_PICKED)) {
        const m = await uploadStudioFile(file);
        setMedia((all) => [m, ...all]);
        setPicked((p) => (p.length >= MAX_PICKED ? p : [...p, m.url]));
      }
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : 'The upload failed.' });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const submit = async () => {
    setWorking(true);
    setError(null);
    const res = await fetch('/api/videos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brief, format, platform, mediaUrls: picked, inspiration }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok || !data?.project?.id) {
      setWorking(false);
      return setError({ message: typeof data?.error === 'string' ? data.error : 'The storyboard couldn’t be written. Please try again.', needsKeys: !!data?.needsKeys });
    }
    router.push(`/dashboard/videos/${data.project.id}`);
  };

  const visual = media.filter((m) => m.kind !== 'audio');

  return (
    <div className="mx-auto max-w-4xl space-y-5 animate-in fade-in slide-in-from-bottom-2 duration-500">
      <section className={cn(card, 'space-y-5 p-5 sm:p-6')}>
        <div>
          <label htmlFor="brief" className="text-sm font-semibold text-[#20212A]">
            What’s the video about?
          </label>
          <p className="mt-0.5 text-xs text-[#20212A]/50">The product or news, who it’s for, the one thing people should remember, and the call to action.</p>
          <textarea
            id="brief"
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            rows={5}
            maxLength={2000}
            placeholder="e.g. Launch of our new cold brew. Smooth, 12-hour steeped, half the acidity. For busy mornings. Order at brewco.in"
            className="mt-2 w-full resize-y rounded-2xl border border-[#20212A]/10 bg-[#FBFAFD] px-4 py-3 text-sm text-[#20212A] outline-none transition focus:border-[#9333EA]/50 focus:bg-white"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-sm font-semibold text-[#20212A]">Format</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {FORMATS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={format === f.key}
                  onClick={() => setFormat(f.key)}
                  className={cn('rounded-xl px-3 py-2 text-left text-sm transition ring-1', format === f.key ? 'bg-[#F3E8FF] font-semibold text-[#20212A] ring-[#9333EA]/40' : 'text-[#20212A]/60 ring-[#20212A]/10 hover:text-[#20212A]')}
                >
                  {f.label}
                  <span className="block text-[11px] font-normal text-[#20212A]/45">{f.hint}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="text-sm font-semibold text-[#20212A]">For</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {(['instagram', 'youtube'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={platform === p}
                  onClick={() => setPlatform(p)}
                  className={cn('h-[52px] rounded-xl px-4 text-sm transition ring-1', platform === p ? 'bg-[#F3E8FF] font-semibold text-[#20212A] ring-[#9333EA]/40' : 'text-[#20212A]/60 ring-[#20212A]/10 hover:text-[#20212A]')}
                >
                  {p === 'instagram' ? 'Instagram Reels' : 'YouTube Shorts'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-[#20212A]">Images and clips to use</p>
            <span className="text-xs text-[#20212A]/45">
              {picked.length}/{MAX_PICKED} picked · optional
            </span>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="ml-auto inline-flex h-9 items-center gap-2 rounded-xl bg-[#F4F2F9] px-3 text-sm font-medium text-[#20212A] transition hover:bg-[#ECE9F3] disabled:opacity-60"
            >
              {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {uploading ? 'Uploading…' : 'Upload'}
            </button>
            <DriveButton
              kinds={['video', 'image']}
              multiple
              align="right"
              onAdded={(f) => {
                setMedia((all) => [{ url: f.url, name: f.name, kind: f.kind as 'video' | 'image' }, ...all.filter((m) => m.url !== f.url)]);
                setPicked((p) => (p.includes(f.url) || p.length >= MAX_PICKED ? p : [...p, f.url]));
              }}
              className="h-9 rounded-xl bg-[#F4F2F9] px-3 text-sm font-medium text-[#20212A] transition hover:bg-[#ECE9F3]"
            />
            <input ref={fileRef} type="file" multiple accept={`${IMAGE_ACCEPT},${VIDEO_ACCEPT}`} className="hidden" onChange={(e) => upload(e.target.files)} />
          </div>
          {visual.length === 0 ? (
            <p className="mt-2 rounded-2xl bg-[#FBFAFD] px-4 py-6 text-center text-sm text-[#20212A]/50">No images or videos in this campaign yet. Upload product shots or clips, or leave it to text and motion.</p>
          ) : (
            <ul className="mt-2 grid max-h-72 grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-6">
              {visual.map((m) => {
                const on = picked.includes(m.url);
                const src = isDriveUrl(m.url) ? driveThumb(m.url) : m.kind === 'video' ? videoPoster(m.url, 240) : thumbnail(m.url, 240);
                return (
                  <li key={m.url}>
                    <button type="button" onClick={() => toggle(m.url)} aria-pressed={on} aria-label={`${on ? 'Remove' : 'Use'} ${m.name}`} className={cn('relative block aspect-square w-full overflow-hidden rounded-xl bg-[#F4F2F9] ring-2 transition', on ? 'ring-[#9333EA]' : 'ring-transparent')}>
                      {src ? (
                        // eslint-disable-next-line @next/next/no-img-element -- ImageKit thumbnail
                        <img src={src} alt={m.name} loading="lazy" className="size-full object-cover" />
                      ) : (
                        <video src={videoPreviewSrc(m.url)} muted playsInline preload="metadata" className="size-full object-cover" />
                      )}
                      {m.kind === 'video' && (
                        <span className="absolute bottom-1 right-1 flex size-5 items-center justify-center rounded-full bg-black/55 text-white">
                          <Play className="ml-px size-2.5 fill-current" />
                        </span>
                      )}
                      <span className={cn('absolute left-1 top-1 flex size-5 items-center justify-center rounded-md ring-2 ring-white', on ? 'bg-[#9333EA] text-white' : 'bg-white/80 text-transparent')}>
                        <Check className="size-3" />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <InspirationBox value={inspiration} onChange={setInspiration} />

      {error && (
        <p role="alert" className="rounded-2xl bg-[#FFF4F4] px-4 py-2.5 text-sm text-[#B42318]">
          {error.message}{' '}
          {error.needsKeys && (
            <Link href="/dashboard/settings/integrations" className="font-semibold underline">
              Connect your AI keys
            </Link>
          )}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Link href="/dashboard/videos" className="inline-flex h-11 items-center rounded-2xl px-4 text-sm font-medium text-[#20212A]/60 hover:text-[#20212A]">
          Cancel
        </Link>
        <button
          type="button"
          onClick={submit}
          disabled={working || uploading || brief.trim().length < 10}
          title={brief.trim().length < 10 ? 'Describe the video first' : undefined}
          className="inline-flex h-11 items-center gap-2 rounded-2xl bg-[#9333EA] px-5 text-sm font-semibold text-white shadow-[0_10px_20px_-10px_rgba(147,51,234,0.8)] transition hover:brightness-110 disabled:opacity-50"
        >
          {working ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} {working ? 'Writing the storyboard…' : 'Write the storyboard'}
        </button>
      </div>
    </div>
  );
}

const DEPTH: Record<Inspiration['depth'], string> = {
  watched: 'Watched in full.',
  frames: 'Read from still frames, so timings are approximate.',
  cover: 'Rough read: Instagram only shares the cover and caption. Upload a screen recording for the full analysis.',
};

/** A reel the user likes, studied for its style (hook, pace, structure), never its content. */
function InspirationBox({ value, onChange }: { value: Inspiration | null; onChange: (v: Inspiration | null) => void }) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState<null | 'link' | 'file'>(null);
  const [error, setError] = useState<{ message: string; needsKeys?: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const study = async (body: { link: string } | File) => {
    setBusy(body instanceof File ? 'file' : 'link');
    setError(null);
    let res: Response | null;
    if (body instanceof File) {
      if (body.size > 100 * 1024 * 1024) {
        setBusy(null);
        return setError({ message: 'Recordings can be up to 100 MB.' });
      }
      const form = new FormData();
      form.append('file', body);
      res = await fetch('/api/videos/inspiration', { method: 'POST', body: form }).catch(() => null);
    } else {
      res = await fetch('/api/videos/inspiration', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    }
    const data = await res?.json().catch(() => null);
    setBusy(null);
    if (fileRef.current) fileRef.current.value = '';
    if (!res?.ok || !data?.inspiration) return setError({ message: typeof data?.error === 'string' ? data.error : 'Couldn’t study that reel. Please try again.', needsKeys: !!data?.needsKeys });
    onChange(data.inspiration);
    setLink('');
  };

  return (
    <section className={cn(card, 'space-y-3 p-5 sm:p-6')}>
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#FFF4D9] text-[#E89B00]">
          <Lightbulb className="size-4" />
        </span>
        <div>
          <p className="text-sm font-semibold text-[#20212A]">
            Inspiration <span className="font-normal text-[#20212A]/45">· optional</span>
          </p>
          <p className="text-xs text-[#20212A]/50">Share a reel you like. Poppit borrows its style (the hook, pace and structure), never its words, footage, brand or music.</p>
        </div>
      </div>

      {value ? (
        <div className="rounded-2xl bg-[#FFFBF0] p-4 ring-1 ring-[#E89B00]/20">
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 truncate text-xs text-[#20212A]/55">
              {value.kind === 'recording' ? 'Your screen recording' : value.source} · {DEPTH[value.depth]}
            </p>
            <button type="button" onClick={() => onChange(null)} aria-label="Remove inspiration" className="flex size-7 shrink-0 items-center justify-center rounded-lg text-[#20212A]/40 hover:bg-white hover:text-[#20212A]">
              <X className="size-4" />
            </button>
          </div>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {value.summary.map((c) => (
              <li key={c} className="rounded-full bg-white px-2.5 py-1 text-xs font-medium text-[#20212A] ring-1 ring-[#20212A]/[0.06]">
                {c}
              </li>
            ))}
          </ul>
          <details className="mt-2 text-xs text-[#20212A]/60">
            <summary className="cursor-pointer font-semibold text-[#20212A]/70">What Poppit took from it</summary>
            <p className="mt-1.5 whitespace-pre-line leading-relaxed">{value.notes.split('\n').slice(1).join('\n')}</p>
          </details>
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative min-w-0 flex-1">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#20212A]/35" />
            <input
              type="url"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && link.trim() && !busy && study({ link })}
              placeholder="Paste a YouTube Shorts or Instagram reel link"
              aria-label="Reel link"
              disabled={!!busy}
              className="h-11 w-full rounded-2xl border border-[#20212A]/10 bg-[#FBFAFD] pl-9 pr-3 text-sm text-[#20212A] outline-none transition focus:border-[#E89B00]/50 focus:bg-white"
            />
          </div>
          <button type="button" onClick={() => study({ link })} disabled={!link.trim() || !!busy} className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#20212A] px-4 text-sm font-semibold text-white transition hover:bg-[#33343f] disabled:opacity-50">
            {busy === 'link' ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} {busy === 'link' ? 'Studying…' : 'Study it'}
          </button>
          <button type="button" onClick={() => fileRef.current?.click()} disabled={!!busy} className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#F4F2F9] px-4 text-sm font-medium text-[#20212A] transition hover:bg-[#ECE9F3] disabled:opacity-50">
            {busy === 'file' ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {busy === 'file' ? 'Watching…' : 'Screen recording'}
          </button>
          <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/webm" className="hidden" onChange={(e) => e.target.files?.[0] && study(e.target.files[0])} />
        </div>
      )}
      {busy && <p className="text-xs text-[#20212A]/50">Studying the reel’s style… this takes about 20 seconds.</p>}
      {!value && !busy && <p className="text-[11px] text-[#20212A]/45">Instagram doesn’t let apps watch reels, so for Instagram a screen recording gives the best result. Recordings are only analysed, never saved.</p>}
      {error && (
        <p role="alert" className="rounded-2xl bg-[#FFF4F4] px-4 py-2.5 text-sm text-[#B42318]">
          {error.message}{' '}
          {error.needsKeys && (
            <Link href="/dashboard/settings/integrations" className="font-semibold underline">
              Connect your AI keys
            </Link>
          )}
        </p>
      )}
    </section>
  );
}
