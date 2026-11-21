'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, Clapperboard, ExternalLink, Eye, Lightbulb, Loader2, Music, Plus, Save, Trash2, Upload, Wand2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { originalVideo, thumbnail, videoPoster, videoPreviewSrc } from '@/lib/imagekit/transformations';
import type { VideoProject } from '@/lib/video/projects';
import { MUSIC_KEYS, MUSIC_TRACKS, SCENE_TYPES, VIDEO_FORMATS, VIDEO_TONES, type Scene, type SceneType, type Storyboard } from '@/lib/video/storyboard';
import { card } from '@/components/posts/platforms';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { STATUS } from './videos-list';
import { AUDIO_ACCEPT, IMAGE_ACCEPT, VIDEO_ACCEPT, uploadStudioFile, type StudioMedia } from './upload';
import { DriveButton } from '@/components/drive/drive-button';
import { driveThumb, isDriveUrl } from '@/lib/drive/links';

// The Video Studio: edit a video's scenes (words, images, clips, timing), its look and music, and
// its post caption. "Preview scenes" shows a still of every scene in seconds; "Render" makes the
// video in the background (about a minute) and updates the same draft on the Posts page.

const SCENE_LABEL: Record<SceneType, { label: string; hint: string }> = {
  hook: { label: 'Hook', hint: 'The big opening line. It decides whether people keep watching.' },
  image: { label: 'Image', hint: 'A product shot or visual, slowly pushing in.' },
  clip: { label: 'Clip', hint: 'A piece of your own video (muted), with an optional line over it.' },
  features: { label: 'Features', hint: '2–3 cards, each “Title: short line”.' },
  stat: { label: 'Number', hint: 'A real number that counts up, with its label.' },
  outro: { label: 'Outro', hint: 'Your logo, a last line and the call to action.' },
};
const FORMAT_LABEL: Record<Storyboard['format'], string> = { vertical: 'Vertical 9:16', square: 'Square 1:1', landscape: 'Landscape 16:9' };
const TONE_LABEL: Record<Storyboard['tone'], string> = {
  default: 'Playful and clean',
  polished: 'Polished',
  'app-store': 'App Store',
  cinematic: 'Cinematic',
  chaotic: 'Fast and loud',
  deadpan: 'Deadpan',
  'yc-parody': 'Startup parody',
};

const input = 'w-full rounded-xl border border-[#20212A]/10 bg-[#FBFAFD] px-3 py-2 text-sm text-[#20212A] outline-none transition focus:border-[#9333EA]/50 focus:bg-white';
const label = 'mb-1 block text-xs font-semibold text-[#20212A]/60';

const blankScene = (type: SceneType): Scene => ({
  type,
  duration: type === 'hook' ? 2.5 : type === 'features' ? 4.5 : 3,
  headline: type === 'image' || type === 'clip' ? null : '',
  text: null,
  image_url: null,
  video_url: null,
  clip_start: type === 'clip' ? 0 : null,
  items: type === 'features' ? ['', ''] : null,
  value: type === 'stat' ? '' : null,
});

export function VideoStudio({ initial, media: initialMedia }: { initial: VideoProject; media: StudioMedia[] }) {
  const [project, setProject] = useState(initial);
  const [sb, setSb] = useState<Storyboard>(initial.storyboard);
  const [caption, setCaption] = useState(initial.caption);
  const [hashtags, setHashtags] = useState(initial.hashtags.join(' '));
  const [platform, setPlatform] = useState(initial.platform);
  const [media, setMedia] = useState(initialMedia);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<null | 'save' | 'preview' | 'render'>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [frames, setFrames] = useState<{ scene: number; image: string }[] | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const rendering = project.status === 'rendering';

  const edit = (next: Storyboard) => {
    setSb(next);
    setDirty(true);
    setFrames(null);
  };
  const setScene = (i: number, patch: Partial<Scene>) => edit({ ...sb, scenes: sb.scenes.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const moveScene = (i: number, by: -1 | 1) => {
    const scenes = [...sb.scenes];
    const [s] = scenes.splice(i, 1);
    scenes.splice(i + by, 0, s);
    edit({ ...sb, scenes });
  };
  const total = sb.scenes.reduce((n, s) => n + (Number(s.duration) || 0), 0);

  // While rendering, check every few seconds until it's done.
  const poll = useCallback(async () => {
    const res = await fetch(`/api/videos/${project.id}`, { cache: 'no-store' }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (data?.project) setProject(data.project);
  }, [project.id]);
  useEffect(() => {
    if (!rendering) return;
    const t = setInterval(poll, 4000);
    return () => clearInterval(t);
  }, [rendering, poll]);

  /** Saves the edits; returns false (with the problems shown) when something must be fixed first. */
  const save = async (): Promise<boolean> => {
    setError(null);
    const res = await fetch(`/api/videos/${project.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storyboard: sb, caption, hashtags: hashtags.split(/[\s,]+/).filter(Boolean), platform }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok || !data?.project) {
      setError(typeof data?.error === 'string' ? data.error : 'Couldn’t save your changes. Please try again.');
      return false;
    }
    setProject(data.project);
    setSb(data.project.storyboard);
    setDirty(false);
    setProblems(data.problems ?? []);
    return !(data.problems ?? []).length;
  };

  const run = async (what: 'save' | 'preview' | 'render') => {
    setBusy(what);
    try {
      const ok = await save();
      if (!ok || what === 'save') return;
      const res = await fetch(`/api/videos/${project.id}/${what}`, { method: 'POST' }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (!res?.ok) {
        if (Array.isArray(data?.problems)) return setProblems(data.problems);
        return setError(typeof data?.error === 'string' ? data.error : 'Something went wrong. Please try again.');
      }
      if (what === 'preview') setFrames(data.frames ?? []);
      else if (data.project) setProject(data.project);
    } finally {
      setBusy(null);
    }
  };

  const addMedia = (m: StudioMedia) => setMedia((all) => [m, ...all.filter((x) => x.url !== m.url)]);
  const draftHref = project.draftId ? `/dashboard/posts/new?draft=${project.draftId}` : null;

  return (
    <div className="grid gap-5 animate-in fade-in slide-in-from-bottom-2 duration-500 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-5">
        {/* Look and sound */}
        <section className={cn(card, 'grid gap-4 p-5 sm:grid-cols-2')}>
          <div className="sm:col-span-2">
            <label htmlFor="title" className={label}>
              Title
            </label>
            <input id="title" value={sb.title} maxLength={80} disabled={rendering} onChange={(e) => edit({ ...sb, title: e.target.value })} className={input} />
          </div>
          <div>
            <label htmlFor="format" className={label}>
              Format
            </label>
            <select id="format" value={sb.format} disabled={rendering} onChange={(e) => edit({ ...sb, format: e.target.value as Storyboard['format'] })} className={input}>
              {VIDEO_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {FORMAT_LABEL[f]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="tone" className={label}>
              Style
            </label>
            <select id="tone" value={sb.tone} disabled={rendering} onChange={(e) => edit({ ...sb, tone: e.target.value as Storyboard['tone'] })} className={input}>
              {VIDEO_TONES.map((t) => (
                <option key={t} value={t}>
                  {TONE_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
          <MusicField sb={sb} disabled={rendering} onChange={edit} onUploaded={addMedia} onError={setError} />
        </section>

        {/* Scenes */}
        <section className="space-y-3">
          <div className="flex items-center gap-2 px-1">
            <h2 className="text-sm font-bold text-[#20212A]">Scenes</h2>
            <span className={cn('text-xs', total < 10 || total > 32 ? 'font-semibold text-[#B42318]' : 'text-[#20212A]/45')}>
              {sb.scenes.length} · {total.toFixed(1)}s {total < 10 || total > 32 ? '(aim for 15–25s)' : ''}
            </span>
          </div>
          {sb.scenes.map((s, i) => (
            <SceneCard
              key={i}
              index={i}
              scene={s}
              count={sb.scenes.length}
              media={media}
              disabled={rendering}
              onChange={(patch) => setScene(i, patch)}
              onMove={(by) => moveScene(i, by)}
              onRemove={() => setRemoving(i)}
              onUploaded={addMedia}
              onError={setError}
            />
          ))}
          {sb.scenes.length < 8 && (
            <div className="flex flex-wrap items-center gap-2 px-1">
              <span className="text-xs font-semibold text-[#20212A]/50">Add a scene:</span>
              {SCENE_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  disabled={rendering}
                  onClick={() => {
                    const scenes = [...sb.scenes];
                    // New scenes go before the outro.
                    const at = scenes[scenes.length - 1]?.type === 'outro' && t !== 'outro' ? scenes.length - 1 : scenes.length;
                    scenes.splice(at, 0, blankScene(t));
                    edit({ ...sb, scenes });
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-white px-2.5 text-xs font-medium text-[#20212A]/70 ring-1 ring-[#20212A]/10 transition hover:text-[#20212A] disabled:opacity-50"
                >
                  <Plus className="size-3" /> {SCENE_LABEL[t].label}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* The post */}
        <section className={cn(card, 'space-y-4 p-5')}>
          <h2 className="text-sm font-bold text-[#20212A]">The post</h2>
          <div>
            <label htmlFor="caption" className={label}>
              Caption
            </label>
            <textarea
              id="caption"
              rows={4}
              maxLength={2200}
              value={caption}
              disabled={rendering}
              onChange={(e) => {
                setCaption(e.target.value);
                setDirty(true);
              }}
              className={cn(input, 'resize-y')}
            />
            {!sb.music_url && sb.music !== 'none' && <p className="mt-1 text-[11px] text-[#20212A]/45">The music credit is added to the caption automatically.</p>}
          </div>
          <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
            <div>
              <label htmlFor="hashtags" className={label}>
                Hashtags
              </label>
              <input
                id="hashtags"
                value={hashtags}
                disabled={rendering}
                onChange={(e) => {
                  setHashtags(e.target.value);
                  setDirty(true);
                }}
                placeholder="#launch #coldbrew"
                className={input}
              />
            </div>
            <div>
              <label htmlFor="platform" className={label}>
                For
              </label>
              <select
                id="platform"
                value={platform}
                disabled={rendering}
                onChange={(e) => {
                  setPlatform(e.target.value as typeof platform);
                  setDirty(true);
                }}
                className={input}
              >
                <option value="instagram">Instagram Reels</option>
                <option value="youtube">YouTube Shorts</option>
              </select>
            </div>
          </div>
        </section>
      </div>

      {/* The video, and the actions */}
      <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        <section className={cn(card, 'space-y-4 p-4')}>
          <div className="flex items-center gap-2">
            <span className={cn('rounded-full px-2.5 py-1 text-xs font-semibold', STATUS[project.status].className)}>{STATUS[project.status].label}</span>
            {dirty && <span className="text-xs text-[#20212A]/50">Unsaved changes</span>}
            {project.duration != null && project.status === 'ready' && !dirty && <span className="text-xs text-[#20212A]/50">{project.duration.toFixed(0)}s</span>}
          </div>

          <div className={cn('relative mx-auto overflow-hidden rounded-2xl bg-[#14151B]', project.storyboard.format === 'vertical' ? 'aspect-[9/16] max-h-[460px]' : project.storyboard.format === 'square' ? 'aspect-square' : 'aspect-video')}>
            {project.videoUrl ? (
              <video key={project.videoUrl} src={originalVideo(project.videoUrl)} poster={project.posterUrl ?? undefined} controls playsInline className="size-full object-contain" />
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-2 px-6 text-center text-sm text-white/60">
                <Clapperboard className="size-7 text-white/40" />
                Not rendered yet. Preview the scenes, then render.
              </div>
            )}
            {rendering && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#14151B]/75 text-sm font-medium text-white">
                <Loader2 className="size-6 animate-spin" />
                Rendering… about a minute
              </div>
            )}
          </div>

          {project.status === 'failed' && project.error && <p className="rounded-xl bg-[#FFF4F4] px-3 py-2 text-xs text-[#B42318]">{project.error}</p>}
          {problems.length > 0 && (
            <div role="alert" className="rounded-xl bg-[#FFF8E6] px-3 py-2 text-xs text-[#8A5A00]">
              <p className="font-semibold">Fix these first:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-[#FFF4F4] px-3 py-2 text-xs text-[#B42318]">
              {error}
            </p>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => run('save')} disabled={!!busy || rendering || !dirty} className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#F4F2F9] text-sm font-medium text-[#20212A] transition hover:bg-[#ECE9F3] disabled:opacity-50">
              {busy === 'save' ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save
            </button>
            <button type="button" onClick={() => run('preview')} disabled={!!busy || rendering} className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#F4F2F9] text-sm font-medium text-[#20212A] transition hover:bg-[#ECE9F3] disabled:opacity-50">
              {busy === 'preview' ? <Loader2 className="size-4 animate-spin" /> : <Eye className="size-4" />} {busy === 'preview' ? 'Previewing…' : 'Preview scenes'}
            </button>
            <button
              type="button"
              onClick={() => run('render')}
              disabled={!!busy || rendering}
              className="col-span-2 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#9333EA] text-sm font-semibold text-white shadow-[0_10px_20px_-10px_rgba(147,51,234,0.8)] transition hover:brightness-110 disabled:opacity-50"
            >
              {busy === 'render' || rendering ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />} {project.videoUrl ? 'Render again' : 'Render video'}
            </button>
          </div>
          {draftHref && project.status === 'ready' && (
            <Link href={draftHref} className="flex items-center justify-center gap-1.5 text-sm font-semibold text-[#9333EA] hover:underline">
              Schedule this video <ExternalLink className="size-3.5" />
            </Link>
          )}
          <p className="text-[11px] leading-relaxed text-[#20212A]/45">Rendering updates the same draft on the Posts page and adds the video to your Media library.</p>
        </section>

        {project.inspiration && (
          <section className={cn(card, 'p-4')}>
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#20212A]">
              <Lightbulb className="size-4 text-[#E89B00]" /> Inspired by
            </h2>
            <p className="mt-0.5 truncate text-[11px] text-[#20212A]/45">{project.inspiration.kind === 'recording' ? 'Your screen recording' : project.inspiration.source}</p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {project.inspiration.summary.map((c) => (
                <li key={c} className="rounded-full bg-[#FFFBF0] px-2.5 py-1 text-[11px] font-medium text-[#20212A] ring-1 ring-[#E89B00]/20">
                  {c}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-[#20212A]/45">Its style only. The words and visuals are yours.</p>
          </section>
        )}

        {frames && (
          <section className={cn(card, 'p-4')}>
            <h2 className="text-sm font-bold text-[#20212A]">Scene preview</h2>
            <p className="text-[11px] text-[#20212A]/45">A still from the middle of each scene. Motion and music appear in the render.</p>
            <ul className="mt-3 grid grid-cols-3 gap-2">
              {frames.map((f) => (
                <li key={f.scene} className="space-y-1">
                  {/* eslint-disable-next-line @next/next/no-img-element -- data URL frame */}
                  <img src={f.image} alt={`Scene ${f.scene + 1}`} className="w-full rounded-lg bg-[#14151B]" />
                  <p className="text-center text-[10px] font-medium text-[#20212A]/50">
                    {f.scene + 1}. {SCENE_LABEL[sb.scenes[f.scene]?.type ?? 'hook'].label}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove this scene?"
        description="Its words and media are taken out of the storyboard. Save or render to keep the change."
        confirmLabel="Remove"
        onConfirm={() => {
          if (removing !== null) edit({ ...sb, scenes: sb.scenes.filter((_, j) => j !== removing) });
          setRemoving(null);
        }}
      />
    </div>
  );
}

function SceneCard({
  index,
  scene: s,
  count,
  media,
  disabled,
  onChange,
  onMove,
  onRemove,
  onUploaded,
  onError,
}: {
  index: number;
  scene: Scene;
  count: number;
  media: StudioMedia[];
  disabled: boolean;
  onChange: (patch: Partial<Scene>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onUploaded: (m: StudioMedia) => void;
  onError: (message: string) => void;
}) {
  const id = (f: string) => `scene-${index}-${f}`;
  const changeType = (type: SceneType) => {
    const blank = blankScene(type);
    onChange({ type, items: s.items ?? blank.items, value: s.value ?? blank.value, clip_start: s.clip_start ?? blank.clip_start, headline: s.headline ?? (type === 'image' || type === 'clip' ? null : '') });
  };
  return (
    <article className={cn(card, 'space-y-3 p-4')}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex size-7 items-center justify-center rounded-lg bg-[#F3E8FF] text-xs font-bold text-[#9333EA]">{index + 1}</span>
        <select aria-label="Scene type" value={s.type} disabled={disabled} onChange={(e) => changeType(e.target.value as SceneType)} className="h-8 rounded-lg border border-[#20212A]/10 bg-white px-2 text-sm font-semibold text-[#20212A]">
          {SCENE_TYPES.map((t) => (
            <option key={t} value={t}>
              {SCENE_LABEL[t].label}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-[#20212A]/60">
          <input
            type="number"
            min={1.2}
            max={6}
            step={0.1}
            value={s.duration}
            disabled={disabled}
            onChange={(e) => onChange({ duration: Number(e.target.value) })}
            aria-label="Seconds on screen"
            className="h-8 w-16 rounded-lg border border-[#20212A]/10 bg-white px-2 text-sm text-[#20212A]"
          />
          s
        </label>
        <div className="ml-auto flex gap-1">
          <IconButton label="Move up" disabled={disabled || index === 0} onClick={() => onMove(-1)}>
            <ArrowUp className="size-3.5" />
          </IconButton>
          <IconButton label="Move down" disabled={disabled || index === count - 1} onClick={() => onMove(1)}>
            <ArrowDown className="size-3.5" />
          </IconButton>
          <IconButton label="Remove scene" danger disabled={disabled || count <= 3} onClick={onRemove}>
            <Trash2 className="size-3.5" />
          </IconButton>
        </div>
      </div>
      <p className="text-[11px] text-[#20212A]/45">{SCENE_LABEL[s.type].hint}</p>

      {s.type === 'image' && <MediaField kind="image" value={s.image_url} media={media} disabled={disabled} onChange={(url) => onChange({ image_url: url })} onUploaded={onUploaded} onError={onError} />}
      {s.type === 'clip' && (
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <MediaField kind="video" value={s.video_url} media={media} disabled={disabled} onChange={(url) => onChange({ video_url: url })} onUploaded={onUploaded} onError={onError} />
          <div>
            <label htmlFor={id('start')} className={label}>
              Start at (s)
            </label>
            <input id={id('start')} type="number" min={0} step={0.5} value={s.clip_start ?? 0} disabled={disabled} onChange={(e) => onChange({ clip_start: Math.max(0, Number(e.target.value) || 0) })} className={cn(input, 'w-24')} />
          </div>
        </div>
      )}
      {s.type === 'stat' && (
        <div>
          <label htmlFor={id('value')} className={label}>
            Number
          </label>
          <input id={id('value')} value={s.value ?? ''} maxLength={16} placeholder="98% or 10,000+" disabled={disabled} onChange={(e) => onChange({ value: e.target.value })} className={input} />
        </div>
      )}
      <div>
        <label htmlFor={id('headline')} className={label}>
          {s.type === 'stat' ? 'Label' : s.type === 'image' || s.type === 'clip' ? 'Line over it (optional)' : 'Headline'}
        </label>
        <input id={id('headline')} value={s.headline ?? ''} maxLength={90} disabled={disabled} onChange={(e) => onChange({ headline: e.target.value || null })} className={input} />
      </div>
      {(s.type === 'hook' || s.type === 'image' || s.type === 'outro') && (
        <div>
          <label htmlFor={id('text')} className={label}>
            {s.type === 'outro' ? 'Call to action' : s.type === 'hook' ? 'Sub-line (optional)' : 'Caption (optional)'}
          </label>
          <input id={id('text')} value={s.text ?? ''} maxLength={140} disabled={disabled} onChange={(e) => onChange({ text: e.target.value || null })} className={input} />
        </div>
      )}
      {s.type === 'features' && (
        <div className="space-y-2">
          <span className={label}>Cards</span>
          {(s.items ?? []).map((item, j) => (
            <div key={j} className="flex gap-2">
              <input
                aria-label={`Card ${j + 1}`}
                value={item}
                maxLength={90}
                placeholder="Title: one short line"
                disabled={disabled}
                onChange={(e) => onChange({ items: (s.items ?? []).map((x, k) => (k === j ? e.target.value : x)) })}
                className={input}
              />
              <IconButton label={`Remove card ${j + 1}`} danger disabled={disabled || (s.items?.length ?? 0) <= 2} onClick={() => onChange({ items: (s.items ?? []).filter((_, k) => k !== j) })}>
                <Trash2 className="size-3.5" />
              </IconButton>
            </div>
          ))}
          {(s.items?.length ?? 0) < 3 && (
            <button type="button" disabled={disabled} onClick={() => onChange({ items: [...(s.items ?? []), ''] })} className="inline-flex items-center gap-1 text-xs font-semibold text-[#9333EA]">
              <Plus className="size-3" /> Add a card
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function MediaField({
  kind,
  value,
  media,
  disabled,
  onChange,
  onUploaded,
  onError,
}: {
  kind: 'image' | 'video';
  value: string | null;
  media: StudioMedia[];
  disabled: boolean;
  onChange: (url: string | null) => void;
  onUploaded: (m: StudioMedia) => void;
  onError: (message: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const options = media.filter((m) => m.kind === kind);
  const current = value && !options.some((m) => m.url === value) ? [{ url: value, name: 'Current', kind }, ...options] : options;
  const preview = value ? (isDriveUrl(value) ? driveThumb(value) : kind === 'video' ? videoPoster(value, 200) : thumbnail(value, 200)) : null;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const m = await uploadStudioFile(file);
      if (m.kind !== kind) throw new Error(kind === 'image' ? 'Choose an image for this scene.' : 'Choose a video for this scene.');
      onUploaded(m);
      onChange(m.url);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'The upload failed.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="flex items-end gap-3">
      <div className="size-16 shrink-0 overflow-hidden rounded-xl bg-[#F4F2F9]">
        {preview && failed !== preview ? (
          // eslint-disable-next-line @next/next/no-img-element -- ImageKit thumbnail (falls back to the video when ImageKit can't make one, e.g. some .mov files)
          <img src={preview} alt="" onError={() => setFailed(preview)} className="size-full object-cover" />
        ) : value && kind === 'video' && !isDriveUrl(value) ? (
          <video src={videoPreviewSrc(value)} muted playsInline preload="metadata" className="size-full object-cover" />
        ) : value ? (
          <span className="flex size-full items-center justify-center text-[10px] font-semibold text-[#20212A]/40">{kind}</span>
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        <label className={label}>{kind === 'image' ? 'Image' : 'Video'}</label>
        <div className="flex gap-2">
          <select value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || null)} className={cn(input, 'min-w-0')}>
            <option value="">{options.length ? `Choose a${kind === 'image' ? 'n image' : ' video'}…` : `No ${kind}s yet, upload one`}</option>
            {current.map((m) => (
              <option key={m.url} value={m.url}>
                {m.name}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => fileRef.current?.click()} disabled={disabled || uploading} aria-label={`Upload a${kind === 'image' ? 'n image' : ' video'}`} className="inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-[#F4F2F9] px-3 text-sm font-medium text-[#20212A] hover:bg-[#ECE9F3] disabled:opacity-50">
            {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
          </button>
          <DriveButton
            kinds={[kind]}
            iconOnly
            align="right"
            label={`A${kind === 'image' ? 'n image' : ' video'} from Google Drive`}
            disabled={disabled}
            onAdded={(f) => {
              onUploaded({ url: f.url, name: f.name, kind });
              onChange(f.url);
            }}
            onError={onError}
            className="h-[38px] w-[44px] shrink-0 rounded-xl bg-[#F4F2F9] hover:bg-[#ECE9F3]"
          />
          <input ref={fileRef} type="file" accept={kind === 'image' ? IMAGE_ACCEPT : VIDEO_ACCEPT} className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
        </div>
      </div>
    </div>
  );
}

function MusicField({ sb, disabled, onChange, onUploaded, onError }: { sb: Storyboard; disabled: boolean; onChange: (sb: Storyboard) => void; onUploaded: (m: StudioMedia) => void; onError: (message: string) => void }) {
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const value = sb.music_url ? 'own' : sb.music;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const m = await uploadStudioFile(file);
      if (m.kind !== 'audio') throw new Error('Choose an audio file (MP3, WAV, M4A, AAC or OGG).');
      onUploaded(m);
      onChange({ ...sb, music_url: m.url });
    } catch (e) {
      onError(e instanceof Error ? e.message : 'The upload failed.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="sm:col-span-2">
      <label htmlFor="music" className={label}>
        Music
      </label>
      <div className="flex gap-2">
        <select
          id="music"
          value={value}
          disabled={disabled || uploading}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'own') return fileRef.current?.click();
            onChange({ ...sb, music_url: null, music: v as Storyboard['music'] });
          }}
          className={input}
        >
          {MUSIC_KEYS.map((k) => (
            <option key={k} value={k}>
              {MUSIC_TRACKS[k].label}
            </option>
          ))}
          <option value="none">No music</option>
          <option value="own">{sb.music_url ? 'Your own audio' : 'Upload your own audio…'}</option>
        </select>
        {sb.music_url && (
          <button type="button" disabled={disabled || uploading} onClick={() => fileRef.current?.click()} className="inline-flex h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-[#F4F2F9] px-3 text-sm font-medium text-[#20212A] hover:bg-[#ECE9F3] disabled:opacity-50">
            {uploading ? <Loader2 className="size-4 animate-spin" /> : <Music className="size-4" />} Replace
          </button>
        )}
        {uploading && !sb.music_url && <Loader2 className="size-4 shrink-0 animate-spin self-center text-[#20212A]/50" />}
        <DriveButton
          kinds={['audio']}
          iconOnly
          align="right"
          label="Audio from Google Drive"
          disabled={disabled || uploading}
          onAdded={(f) => {
            onUploaded({ url: f.url, name: f.name, kind: 'audio' });
            onChange({ ...sb, music_url: f.url });
          }}
          onError={onError}
          className="h-[38px] w-[44px] shrink-0 rounded-xl bg-[#F4F2F9] hover:bg-[#ECE9F3]"
        />
        <input ref={fileRef} type="file" accept={AUDIO_ACCEPT} className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
      </div>
      {sb.music_url &&
        (isDriveUrl(sb.music_url) ? (
          <a href={sb.music_url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#2684FC] hover:underline">
            Your audio from Google Drive (opens in Drive)
          </a>
        ) : (
          <audio src={sb.music_url} controls className="mt-2 h-9 w-full" />
        ))}
      {!sb.music_url && sb.music !== 'none' && <p className="mt-1 text-[11px] text-[#20212A]/45">Music by Sascha Ende (CC BY 4.0). Cuts land on the beat.</p>}
    </div>
  );
}

function IconButton({ label: name, danger, disabled, onClick, children }: { label: string; danger?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      disabled={disabled}
      onClick={onClick}
      className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg text-[#20212A]/45 transition disabled:opacity-30', danger ? 'hover:bg-[#FFF4F4] hover:text-[#B42318]' : 'hover:bg-[#F4F2F9] hover:text-[#20212A]')}
    >
      {children}
    </button>
  );
}
