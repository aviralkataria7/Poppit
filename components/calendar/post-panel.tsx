'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CalendarClock, CheckCircle2, ExternalLink, Loader2, Pencil, Sparkles, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { isEditable, isVideo, type Delivery, type Post, type PostPlatform } from '@/lib/posts/types';
import { card, PLATFORM_META } from '@/components/posts/platforms';
import { PlatformPreview } from '@/components/posts/post-preview';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { STATUS_STYLE } from './post-card';
import { label, partsIn, sameZone, timeLabel } from './time';

// The post opened from the calendar: a live preview for each of its platforms, what goes out where
// (account, platform settings, delivery status), and quick actions: move it to another time,
// edit it in the composer, or delete it.


function Row({ label: name, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-sm">
      <span className="shrink-0 text-[#20212A]/50">{name}</span>
      <span className="min-w-0 text-right font-medium text-[#20212A]">{children}</span>
    </div>
  );
}

/** What this platform gets: format, settings and how it went. */
function PlatformDetails({ post, platform }: { post: Post; platform: PostPlatform }) {
  const target = post.targets.find((t) => t.platform === platform);
  const delivery: Delivery | undefined = post.deliveries.find((d) => d.platform === platform);
  const videos = post.media.filter(isVideo).length;
  const images = post.media.length - videos;
  const format =
    platform === 'youtube'
      ? 'Video / Short'
      : videos
          ? 'Reel'
          : images > 1
            ? `Carousel (${images} images)`
            : 'Single image';
  return (
    <div className="divide-y divide-[#20212A]/[0.05]">
      <Row label="Account">{target?.label ?? 'Not set'}</Row>
      <Row label="Format">{format}</Row>
      {platform === 'youtube' && (
        <>
          <Row label="Visibility">{post.options.youtube.privacyStatus.charAt(0).toUpperCase() + post.options.youtube.privacyStatus.slice(1)}</Row>
          <Row label="Notify subscribers">{post.options.youtube.notifySubscribers ? 'Yes' : 'No'}</Row>
        </>
      )}
      {delivery && (
        <Row label="Status">
          <span
            className={cn(
              'inline-flex items-center gap-1',
              delivery.status === 'published' ? 'text-[#1FA97A]' : delivery.status === 'failed' ? 'text-[#B42318]' : delivery.status === 'scheduled' ? 'text-[#2E8FE6]' : 'text-[#B87A00]',
            )}
          >
            {delivery.status === 'published' ? <CheckCircle2 className="size-3.5" /> : delivery.status === 'failed' ? <AlertCircle className="size-3.5" /> : null}
            {delivery.status === 'scheduled' ? 'Scheduled' : delivery.status === 'in-progress' ? 'Processing' : delivery.status.charAt(0).toUpperCase() + delivery.status.slice(1)}
            {delivery.publicUrl && (
              <a href={delivery.publicUrl} target="_blank" rel="noopener noreferrer" className="ml-1 inline-flex items-center gap-0.5 text-[#2E8FE6] hover:underline">
                View <ExternalLink className="size-3" />
              </a>
            )}
          </span>
        </Row>
      )}
      {delivery?.error && <p className="py-1.5 text-xs text-[#B42318]">{delivery.error}</p>}
    </div>
  );
}

export function PostPanel({
  post,
  timeZone,
  saving,
  onClose,
  onReschedule,
  onDeleted,
}: {
  post: Post;
  timeZone: string;
  saving: boolean;
  onClose: () => void;
  onReschedule: (date: string, time: string) => void;
  onDeleted: () => void;
}) {
  const [platform, setPlatform] = useState<PostPlatform>(post.platforms[0]);
  const shown = post.platforms.includes(platform) ? platform : post.platforms[0];
  const at = partsIn(post.scheduledAt!, timeZone);
  const [date, setDate] = useState(at.date);
  const [time, setTime] = useState(`${String(at.hour).padStart(2, '0')}:${String(at.minute).padStart(2, '0')}`);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = STATUS_STYLE[post.status];
  const movable = post.status === 'scheduled';
  const changed = date !== at.date || time !== `${String(at.hour).padStart(2, '0')}:${String(at.minute).padStart(2, '0')}`;
  const target = post.targets.find((t) => t.platform === shown);

  const remove = async () => {
    setDeleting(true);
    setError(null);
    const res = await fetch(`/api/posts/${encodeURIComponent(post.id)}`, { method: 'DELETE' }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setDeleting(false);
    if (!res?.ok) {
      setError(typeof data?.error === 'string' ? data.error : 'Could not delete the post.');
      return;
    }
    onDeleted();
  };

  return (
    <section className={cn(card, 'space-y-4 p-4 sm:p-5')} aria-label="Post preview">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', status.badge)}>{status.label}</span>
            {post.source === 'ai' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#FFECEC] px-2 py-0.5 text-[11px] font-semibold text-[#FF5C5C]">
                <Sparkles className="size-3" /> AI
              </span>
            )}
          </div>
          <h2 className="mt-1.5 line-clamp-2 font-semibold text-[#20212A]">{post.title || 'Untitled post'}</h2>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#20212A]/55">
            <CalendarClock className="size-3.5" />
            {label(at.date, { weekday: 'long', month: 'short', day: 'numeric' })} · {timeLabel(at.hour, at.minute)}
            {post.timeZone && !sameZone(post.timeZone, timeZone) && <span className="text-[#20212A]/40"> · set in {post.timeZone.replace(/_/g, ' ')}</span>}
          </p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close preview" className="flex size-9 shrink-0 items-center justify-center rounded-xl text-[#20212A]/45 transition hover:bg-[#F4F2F9] hover:text-[#20212A]">
          <X className="size-5" />
        </button>
      </div>

      {/* One tab per platform: preview and details as that platform shows them. */}
      {post.platforms.length > 1 && (
        <div role="tablist" aria-label="Platform" className="flex gap-1 rounded-xl bg-[#F4F2F9] p-1">
          {post.platforms.map((p) => {
            const meta = PLATFORM_META[p];
            return (
              <button
                key={p}
                role="tab"
                type="button"
                aria-selected={shown === p}
                onClick={() => setPlatform(p)}
                className={cn('inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition', shown === p ? 'bg-white shadow-sm' : 'text-[#20212A]/50 hover:text-[#20212A]')}
                style={shown === p ? { color: meta.color } : undefined}
              >
                <meta.Icon className="size-3.5" /> {meta.label}
              </button>
            );
          })}
        </div>
      )}

      <PlatformPreview platform={shown} data={{ title: post.title, caption: post.caption, hashtags: post.hashtags, media: post.media[0] ?? null, account: target?.label ?? 'yourbrand' }} />

      <div className="rounded-2xl bg-[#FAF9FD] px-3.5 py-2 ring-1 ring-[#20212A]/[0.05]">
        <p className="flex items-center gap-1.5 pt-1 text-xs font-semibold uppercase tracking-wide text-[#20212A]/40">
          {(() => {
            const Icon = PLATFORM_META[shown].Icon;
            return <Icon className="size-3.5" />;
          })()}
          {PLATFORM_META[shown].label} details
        </p>
        <PlatformDetails post={post} platform={shown} />
      </div>

      {post.error && (
        <p className="flex items-start gap-1.5 rounded-xl bg-[#FFF4F4] px-3 py-2 text-xs text-[#B42318]">
          <AlertCircle className="mt-px size-3.5 shrink-0" /> {post.error}
        </p>
      )}

      {/* Move it without dragging (works on touch screens too). */}
      {movable && (
        <div className="space-y-2 rounded-2xl bg-[#E5F3FF]/50 p-3 ring-1 ring-[#2E8FE6]/15">
          <p className="text-sm font-semibold text-[#20212A]">Reschedule</p>
          <div className="flex flex-wrap gap-2">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" className="h-10 min-w-0 flex-1 rounded-xl bg-white px-3 text-sm outline-none ring-1 ring-[#20212A]/10 focus:ring-2 focus:ring-[#2E8FE6]/50" />
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time" className="h-10 w-32 rounded-xl bg-white px-3 text-sm outline-none ring-1 ring-[#20212A]/10 focus:ring-2 focus:ring-[#2E8FE6]/50" />
          </div>
          <button
            type="button"
            disabled={!changed || saving || !date || !time}
            onClick={() => onReschedule(date, time)}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#2E8FE6] text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : <CalendarClock className="size-4" />} {saving ? 'Moving…' : 'Move post'}
          </button>
          <p className="text-[11px] text-[#20212A]/45">Times in {timeZone.replace(/_/g, ' ')}.</p>
        </div>
      )}

      {error && <p className="text-sm text-[#B42318]" role="alert">{error}</p>}

      <div className="flex gap-2">
        {isEditable(post) && (
          <Link
            href={`/dashboard/posts/${encodeURIComponent(post.id)}/edit`}
            className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-[#20212A] text-sm font-semibold text-white transition hover:bg-[#33343f]"
          >
            <Pencil className="size-4" /> Edit post
          </Link>
        )}
        {post.status !== 'publishing' && (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            disabled={deleting}
            aria-label="Delete post"
            className={cn('inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[#20212A]/10 px-3 text-sm font-medium text-[#20212A]/60 transition hover:border-[#B42318]/30 hover:bg-[#FFF4F4] hover:text-[#B42318]', !isEditable(post) && 'flex-1')}
          >
            {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            {!isEditable(post) && 'Delete'}
          </button>
        )}
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={post.status === 'published' ? 'Remove this post from Poppit?' : 'Delete this post?'}
          description={
            post.status === 'published'
              ? `“${post.title || 'This post'}” is removed from Poppit only. It stays live on Instagram / YouTube (delete it there if you want it gone), and its numbers stay in Analytics.`
              : post.status === 'scheduled'
                ? `“${post.title || 'This post'}” is removed and won’t be published. This can’t be undone.`
                : `“${post.title || 'This post'}” is removed for good. This can’t be undone.`
          }
          confirmLabel="Delete"
          onConfirm={remove}
        />
      </div>
    </section>
  );
}
