'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Copy, ExternalLink, ImagePlus, Images, Loader2, PenLine, Play, Trash2, Upload } from 'lucide-react';
import { cn } from '@/lib/utils';
import { thumbnail, videoPoster, videoPreviewSrc } from '@/lib/imagekit/transformations';
import type { LibraryItem } from '@/lib/media-library';
import { card } from '@/components/posts/platforms';
import { uploadVideo } from '@/components/posts/post-composer';
import { DriveButton } from '@/components/drive/drive-button';
import { isLocalFileUrl, localPreviewSrc } from '@/lib/local-media-url';

// The media library: every image and video in the campaign (uploads, AI images, edits and the
// agents' images). Filter, upload, copy a link, select several and start a post with them.

type Filter = 'all' | 'image' | 'video' | 'ai' | 'upload';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'image', label: 'Images' },
  { key: 'video', label: 'Videos' },
  { key: 'ai', label: 'AI made' },
  { key: 'upload', label: 'Uploads' },
];
const SOURCE: Record<LibraryItem['source'], string> = { upload: 'Upload', generated: 'AI image', edited: 'Edited', agent: 'AI team' };
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
/** Most files in one upload (a whole series of reels fits). */
const MAX_UPLOAD_FILES = 200;
/** How long the library keeps checking for Drive imports to land. */
const IMPORT_WATCH_MS = 20 * 60_000;

export function MediaLibrary({ items }: { items: LibraryItem[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  // Drive files being copied into the library in the background: how many, and since when.
  const [importing, setImporting] = useState<{ count: number; baseline: number; since: number } | null>(null);
  const pendingDrive = useRef<string[]>([]);
  const driveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const shown = items.filter((i) =>
    filter === 'all' ? true : filter === 'image' || filter === 'video' ? i.kind === filter : filter === 'ai' ? i.source !== 'upload' : i.source === 'upload',
  );

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files);
    const picked = list.slice(0, MAX_UPLOAD_FILES);
    setUploading({ done: 0, total: picked.length });
    setError(null);
    // One at a time (videos are large); a file that fails doesn't stop the rest.
    const failed: string[] = [];
    for (const [i, file] of picked.entries()) {
      try {
        if (file.type.startsWith('video/')) {
          await uploadVideo(file);
        } else if (IMAGE_TYPES.includes(file.type)) {
          const form = new FormData();
          form.append('file', file);
          const res = await fetch('/api/media/upload', { method: 'POST', body: form });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'upload failed');
        } else {
          throw new Error('not an image or video Poppit can use');
        }
      } catch (e) {
        failed.push(`${file.name} (${e instanceof Error ? e.message : 'upload failed'})`);
      }
      setUploading({ done: i + 1, total: picked.length });
      // Show finished files as they arrive in a long upload.
      if ((i + 1) % 5 === 0) router.refresh();
    }
    router.refresh();
    const skipped = list.length - picked.length;
    if (failed.length || skipped)
      setError(
        [failed.length ? `${failed.length} file${failed.length === 1 ? '' : 's'} didn’t upload: ${failed.slice(0, 5).join('; ')}${failed.length > 5 ? '…' : ''}` : '', skipped ? `Only ${MAX_UPLOAD_FILES} files go in one upload; ${skipped} weren’t uploaded.` : '']
          .filter(Boolean)
          .join(' '),
      );
    setUploading(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  // Files picked in Google Drive arrive one by one: send them for import together.
  const queueDrive = (fileId: string) => {
    pendingDrive.current.push(fileId);
    if (driveTimer.current) clearTimeout(driveTimer.current);
    driveTimer.current = setTimeout(async () => {
      const fileIds = pendingDrive.current.splice(0);
      const res = await fetch('/api/media/import-drive', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileIds }) }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (!res?.ok) return setError(typeof data?.error === 'string' ? data.error : 'Couldn’t start the Google Drive import. Please try again.');
      setImporting((cur) => ({ count: (cur?.count ?? 0) + (data?.queued ?? fileIds.length), baseline: cur?.baseline ?? items.length, since: cur?.since ?? Date.now() }));
    }, 800);
  };

  // While Drive files are being copied, check the library every few seconds until they've all landed.
  useEffect(() => {
    if (!importing) return;
    if (items.length >= importing.baseline + importing.count || Date.now() - importing.since > IMPORT_WATCH_MS) {
      setImporting(null);
      return;
    }
    const t = setTimeout(() => router.refresh(), 6000);
    return () => clearTimeout(t);
  }, [importing, items.length, router]);

  const remove = async (item: LibraryItem) => {
    const res = await fetch(`/api/media/library/${encodeURIComponent(item.id)}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) return setError('Couldn’t remove it. Please try again.');
    setSelected((s) => s.filter((u) => u !== item.url));
    router.refresh();
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      setTimeout(() => setCopied((c) => (c === url ? null : c)), 1500);
    } catch {
      setError('Couldn’t copy the link.');
    }
  };

  const toggle = (url: string) => setSelected((s) => (s.includes(url) ? s.filter((u) => u !== url) : s.length >= 10 ? s : [...s, url]));
  const newPostHref = `/dashboard/posts/new?${selected.map((u) => `media=${encodeURIComponent(u)}`).join('&')}`;

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Filter media" className="flex min-w-0 gap-1 overflow-x-auto rounded-2xl bg-white p-1 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04]">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              role="tab"
              type="button"
              aria-selected={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={cn('inline-flex h-9 shrink-0 items-center rounded-xl px-3.5 text-sm font-medium transition', filter === f.key ? 'bg-[#F4F2F9] text-[#20212A] shadow-sm ring-1 ring-[#20212A]/5' : 'text-[#20212A]/55 hover:text-[#20212A]')}
            >
              {f.label}
            </button>
          ))}
        </div>
        <span className="text-sm text-[#20212A]/50">
          {shown.length} item{shown.length === 1 ? '' : 's'}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          {selected.length > 0 && (
            <Link href={newPostHref} className="inline-flex h-11 items-center gap-2 rounded-2xl bg-[#0EA5A4] px-4 text-sm font-semibold text-white transition hover:brightness-110">
              <PenLine className="size-4" /> New post with {selected.length}
            </Link>
          )}
          <DriveButton
            kinds={['video', 'image']}
            multiple
            align="right"
            disabled={!!uploading}
            onAdded={(f) => queueDrive(f.id)}
            onError={(message) => setError(message)}
            className="inline-flex h-11 items-center gap-2 rounded-2xl bg-white px-4 text-sm font-semibold text-[#20212A] ring-1 ring-[#20212A]/10 transition hover:bg-[#F4F2F9]"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={!!uploading}
            className="inline-flex h-11 items-center gap-2 rounded-2xl bg-[#20212A] px-4 text-sm font-semibold text-white shadow-[0_10px_20px_-10px_rgba(32,33,42,0.7)] transition hover:bg-[#33343f] disabled:opacity-60"
          >
            {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {uploading ? `Uploading ${Math.min(uploading.done + 1, uploading.total)} of ${uploading.total}…` : 'Upload'}
          </button>
          <input ref={fileRef} type="file" multiple accept={[...IMAGE_TYPES, 'video/mp4', 'video/quicktime', 'video/webm'].join(',')} className="hidden" onChange={(e) => upload(e.target.files)} />
        </div>
      </div>

      {importing && (
        <p role="status" className="flex items-center gap-2 rounded-2xl bg-[#EEF4FF] px-4 py-2.5 text-sm text-[#2F5BD3]">
          <Loader2 className="size-4 shrink-0 animate-spin" />
          Copying {importing.count} file{importing.count === 1 ? '' : 's'} from Google Drive. They appear here as each one finishes; you can leave this page.
        </p>
      )}

      {error && (
        <p role="alert" className="rounded-2xl bg-[#FFF4F4] px-4 py-2.5 text-sm text-[#B42318]">
          {error}
        </p>
      )}

      {shown.length === 0 ? (
        <section className={cn(card, 'flex flex-col items-center px-6 py-16 text-center')}>
          <span className="flex size-14 items-center justify-center rounded-2xl bg-[#DFF6F5] text-[#0EA5A4]">
            <Images className="size-6" />
          </span>
          <p className="mt-4 font-semibold text-[#20212A]">{items.length ? 'Nothing matches this filter' : 'No media yet'}</p>
          <p className="mt-1 max-w-sm text-sm text-[#20212A]/50">Images and videos you upload, generate or edit, and the AI team’s images, all collect here.</p>
          <button type="button" onClick={() => fileRef.current?.click()} className="mt-6 inline-flex h-11 items-center gap-2 rounded-2xl bg-[#20212A] px-4 text-sm font-semibold text-white">
            <ImagePlus className="size-4" /> Upload media
          </button>
        </section>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {shown.map((item) => {
            const isSelected = selected.includes(item.url);
            const poster = item.kind === 'video' ? videoPoster(item.url, 480) : null;
            return (
              <li key={item.url} className={cn(card, 'group relative overflow-hidden p-2 transition', isSelected && 'ring-2 ring-[#0EA5A4]')}>
                <button type="button" onClick={() => toggle(item.url)} aria-pressed={isSelected} aria-label={`${isSelected ? 'Deselect' : 'Select'} ${item.name}`} className="relative block aspect-square w-full overflow-hidden rounded-[18px] bg-[#F4F2F9]">
                  {item.kind === 'video' ? (
                    poster ? (
                      // eslint-disable-next-line @next/next/no-img-element -- ImageKit video thumbnail
                      <img src={poster} alt={item.name} loading="lazy" className="size-full object-cover" />
                    ) : (
                      <video src={isLocalFileUrl(item.url) ? `${localPreviewSrc(item.url)}#t=0.5` : videoPreviewSrc(item.url)} muted playsInline preload="metadata" className="size-full object-cover" />
                    )
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element -- ImageKit URL, resized by ImageKit
                    <img src={thumbnail(item.url, 480)} alt={item.name} loading="lazy" className="size-full object-cover" />
                  )}
                  {item.kind === 'video' && (
                    <span className="absolute inset-0 flex items-center justify-center">
                      <span className="flex size-10 items-center justify-center rounded-full bg-black/55 text-white">
                        <Play className="ml-0.5 size-4 fill-current" />
                      </span>
                    </span>
                  )}
                  <span className={cn('absolute left-2 top-2 flex size-6 items-center justify-center rounded-lg ring-2 ring-white transition', isSelected ? 'bg-[#0EA5A4] text-white' : 'bg-white/80 text-transparent group-hover:text-[#20212A]/30')}>
                    <Check className="size-4" />
                  </span>
                </button>
                <div className="flex items-center gap-1 px-1 pt-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[#20212A]">{item.name}</p>
                    <p className="truncate text-[11px] text-[#20212A]/45">
                      {SOURCE[item.source]}
                      {item.usedIn ? ` · in ${item.usedIn} post${item.usedIn === 1 ? '' : 's'}` : ''}
                    </p>
                  </div>
                  <button type="button" onClick={() => copy(item.url)} aria-label="Copy link" className="flex size-7 items-center justify-center rounded-lg text-[#20212A]/40 hover:bg-[#F4F2F9] hover:text-[#20212A]">
                    {copied === item.url ? <Check className="size-3.5 text-[#1FA97A]" /> : <Copy className="size-3.5" />}
                  </button>
                  <a href={isLocalFileUrl(item.url) ? localPreviewSrc(item.url) : item.url} target="_blank" rel="noopener noreferrer" aria-label="Open full size" className="flex size-7 items-center justify-center rounded-lg text-[#20212A]/40 hover:bg-[#F4F2F9] hover:text-[#20212A]">
                    <ExternalLink className="size-3.5" />
                  </a>
                  {item.removable && (
                    <button type="button" onClick={() => remove(item)} aria-label="Remove from library" className="flex size-7 items-center justify-center rounded-lg text-[#20212A]/40 hover:bg-[#FFF4F4] hover:text-[#B42318]">
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {shown.length > 0 && <p className="text-xs text-[#20212A]/45">Select up to 10 to start a post with them. Removing an item hides it here; posts that use it keep working.</p>}
    </div>
  );
}
