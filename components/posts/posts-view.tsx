'use client';

import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, CalendarClock, CheckCircle2, Clapperboard, ExternalLink, FilePen, ImageOff, Loader2, Pencil, Sparkles, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { zonedTimeToUtc } from '@/lib/orchestration/repeat';
import { isEditable, type Delivery, type Post, type PostMedia, type PostStatus } from '@/lib/posts/types';
import type { AiDraft } from '@/lib/posts/store';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { CreatePostMenu } from './create-post-menu';
import { card, platformMeta } from './platforms';
import { MediaThumb } from './media-thumb';

// The Posts page: every post in the campaign, made by hand or by the AI team, plus the Creator
// Agent's drafts waiting to be turned into posts. Filter by status; delete posts you don't need.

type Filter = 'all' | 'scheduled' | 'draft' | 'ai' | 'published';

const STATUS: Record<PostStatus, { label: string; className: string }> = {
  scheduled: { label: 'Scheduled', className: 'bg-[#E5F3FF] text-[#2E8FE6]' },
  draft: { label: 'Draft', className: 'bg-[#20212A]/[0.06] text-[#20212A]/60' },
  publishing: { label: 'Publishing…', className: 'bg-[#FFF4D9] text-[#B87A00]' },
  published: { label: 'Published', className: 'bg-[#E2F7EE] text-[#1FA97A]' },
  failed: { label: 'Failed', className: 'bg-[#FFF4F4] text-[#B42318]' },
};

const noSubscribe = () => () => {};
const WHEN_FORMAT: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
/** A date in the viewer's own time zone (in the post's zone until the browser takes over). */
function When({ ms, zone }: { ms: number; zone: string | null }) {
  const text = useSyncExternalStore(
    noSubscribe,
    () => new Date(ms).toLocaleString(undefined, WHEN_FORMAT),
    // On the server, show it in the post's own zone so the card is never blank while the page loads.
    () => new Date(ms).toLocaleString('en-GB', { ...WHEN_FORMAT, timeZone: zone ?? undefined }),
  );
  // Only note the zone when it really gives a different clock time (Asia/Kolkata and Asia/Calcutta are the same).
  const zoneNote = useSyncExternalStore(
    noSubscribe,
    () => (zone && new Date(ms).toLocaleString('en-GB', { ...WHEN_FORMAT, timeZone: zone }) !== new Date(ms).toLocaleString('en-GB', WHEN_FORMAT) ? ` · set in ${zone}` : ''),
    () => '',
  );
  return (
    <time dateTime={new Date(ms).toISOString()}>
      {text}
      {zoneNote}
    </time>
  );
}

export function PostsView({ posts, drafts }: { posts: Post[]; drafts: AiDraft[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>('all');
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ id: string; kind: 'post' | 'draft'; title: string; published?: boolean } | null>(null);

  // While a post is publishing, keep its delivery status fresh.
  const publishing = posts.some((p) => p.status === 'publishing');
  useEffect(() => {
    if (!publishing) return;
    // Once a minute: each refresh re-reads every post of the campaign from Firestore.
    const timer = setInterval(() => document.visibilityState === 'visible' && router.refresh(), 60_000);
    return () => clearInterval(timer);
  }, [publishing, router]);

  const shownPosts = posts.filter((p) =>
    filter === 'all' ? true : filter === 'ai' ? p.source === 'ai' : p.status === filter,
  );
  const shownDrafts = filter === 'all' || filter === 'ai' ? drafts : [];

  const remove = async (id: string, kind: 'post' | 'draft') => {
    setDeleting(id);
    setError(null);
    const res = await fetch(kind === 'draft' ? `/api/drafts/${encodeURIComponent(id)}` : `/api/posts/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
    setDeleting(null);
    if (!res?.ok) {
      const data = await res?.json().catch(() => null);
      setError(typeof data?.error === 'string' ? data.error : `Could not delete the ${kind}. Please try again.`);
    }
    router.refresh();
  };

  const filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'scheduled', label: 'Scheduled' },
    { key: 'draft', label: 'Drafts' },
    { key: 'ai', label: 'AI generated' },
    { key: 'published', label: 'Published' },
  ];

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        title={asking?.kind === 'draft' ? 'Delete this AI draft?' : asking?.published ? 'Remove this post from Poppit?' : 'Delete this post?'}
        description={
          asking?.kind === 'draft'
            ? `“${asking.title || 'This draft'}” is removed from your posts, and the AI team won’t reuse it. This can’t be undone.`
            : asking?.published
              ? `“${asking.title || 'This post'}” is removed from Poppit only. It stays live on Instagram / YouTube (delete it there if you want it gone), and its numbers stay in Analytics.`
              : `“${asking?.title || 'This post'}” is removed for good. If it was scheduled, it won’t be published. This can’t be undone.`
        }
        confirmLabel="Delete"
        onConfirm={() => asking && remove(asking.id, asking.kind)}
      />
      {/* Filters and Create Post (the page header already says "Posts"). */}
      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Filter posts" className="flex min-w-0 flex-1 gap-1 overflow-x-auto rounded-2xl bg-white p-1 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04] sm:flex-none">
          {filters.map((f) => (
            <button
              key={f.key}
              role="tab"
              aria-selected={filter === f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={cn(
                'inline-flex h-9 shrink-0 items-center rounded-xl px-3.5 text-sm font-medium transition',
                filter === f.key ? 'bg-[#F4F2F9] text-[#20212A] shadow-sm ring-1 ring-[#20212A]/5' : 'text-[#20212A]/55 hover:text-[#20212A]',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <CreatePostMenu className="max-sm:w-full sm:ml-auto" />
        {error && <p className="w-full text-sm text-[#B42318]" role="alert">{error}</p>}
      </div>

      {shownPosts.length === 0 && shownDrafts.length === 0 ? (
        <section className={cn(card, 'flex flex-col items-center px-6 py-16 text-center')}>
          <span className="flex size-14 items-center justify-center rounded-2xl bg-[#FFF4D9] text-[#E89B00]">
            <FilePen className="size-6" />
          </span>
          <p className="mt-4 font-semibold text-[#20212A]">{filter === 'all' ? 'No posts yet' : 'Nothing here yet'}</p>
          <p className="mt-1 max-w-sm text-sm text-[#20212A]/50">Create a post yourself, or ask the AI team to write one for you.</p>
          <div className="mt-6">
            <CreatePostMenu />
          </div>
        </section>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shownPosts.map((post) => (
            <PostCard key={post.id} post={post} deleting={deleting === post.id} onDelete={() => setAsking({ id: post.id, kind: 'post', title: post.title, published: post.status === 'published' })} />
          ))}
          {shownDrafts.map((draft) => (
            <DraftCard key={draft.id} draft={draft} deleting={deleting === draft.id} onDelete={() => setAsking({ id: draft.id, kind: 'draft', title: draft.title })} />
          ))}
        </div>
      )}
    </div>
  );
}

function Cover({ media, alt }: { media: Pick<PostMedia, 'url' | 'kind'> | null; alt: string }) {
  return (
    <div className="relative aspect-[4/3] overflow-hidden rounded-[20px] bg-[#F4F2F9]">
      {media ? (
        <MediaThumb media={{ ...media, name: alt }} width={640} className="size-full" />
      ) : (
        <span className="flex size-full items-center justify-center text-[#20212A]/25">
          <ImageOff className="size-8" />
        </span>
      )}
    </div>
  );
}

function PlatformBadges({ platforms }: { platforms: string[] }) {
  return (
    <span className="flex -space-x-1.5">
      {platforms.map((p) => {
        const meta = platformMeta(p);
        return (
          <span key={p} title={meta.label} className="flex size-7 items-center justify-center rounded-full ring-2 ring-white" style={{ background: meta.tint, color: meta.color }}>
            <meta.Icon className="size-3.5" />
          </span>
        );
      })}
    </span>
  );
}

function PostCard({ post, deleting, onDelete }: { post: Post; deleting: boolean; onDelete: () => void }) {
  const status = STATUS[post.status] ?? STATUS.draft;
  return (
    <article className={cn(card, 'group flex flex-col p-3')}>
      <Cover media={post.media[0] ?? null} alt={post.title || 'Post image'} />
      <div className="flex flex-1 flex-col px-2 pb-1 pt-3">
        <div className="flex items-center gap-2">
          <PlatformBadges platforms={post.platforms} />
          <span className={cn('ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold', status.className)}>{status.label}</span>
          {post.source === 'ai' && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#FFECEC] px-2 py-0.5 text-[11px] font-semibold text-[#FF5C5C]">
              <Sparkles className="size-3" /> AI
            </span>
          )}
        </div>
        <h3 className="mt-2.5 line-clamp-1 font-semibold text-[#20212A]">{post.title || 'Untitled post'}</h3>
        <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-[#20212A]/60">{post.caption || 'No caption'}</p>
        {post.hashtags.length > 0 && <p className="mt-1.5 line-clamp-1 text-xs text-[#2E8FE6]">{post.hashtags.join(' ')}</p>}
        <p className="mt-auto flex items-start gap-2 pt-3 text-xs text-[#20212A]/50">
          <CalendarClock className="mt-px size-3.5 shrink-0" />
          {post.status === 'published' && post.publishedAt ? (
            <span>
              Published <When ms={post.publishedAt} zone={null} />
            </span>
          ) : post.scheduledAt ? (
            <When ms={post.scheduledAt} zone={post.timeZone} />
          ) : post.scheduledLocal && post.timeZone && zonedTimeToUtc(post.scheduledLocal.date, post.scheduledLocal.time, post.timeZone) !== null ? (
            // A draft with a time picked (e.g. by the Scheduler Agent before an account was connected).
            <span>
              Planned for <When ms={zonedTimeToUtc(post.scheduledLocal.date, post.scheduledLocal.time, post.timeZone)!} zone={post.timeZone} /> · not scheduled yet
            </span>
          ) : (
            <span>Not scheduled</span>
          )}
        </p>
        {post.deliveries.length > 0 && <Deliveries deliveries={post.deliveries} />}
        {post.error && (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-[#FFF4F4] px-2.5 py-1.5 text-xs text-[#B42318]">
            <AlertCircle className="mt-px size-3.5 shrink-0" />
            <span className="line-clamp-3">{post.error}</span>
          </p>
        )}
        <div className="mt-2.5 flex items-center gap-1 border-t border-[#20212A]/[0.05] pt-2.5">
          <span className="ml-auto flex items-center gap-1">
            {/* Not published yet: edit it or pick a new time. */}
            {isEditable(post) && (
              <Link
                href={`/dashboard/posts/${encodeURIComponent(post.id)}/edit`}
                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#F4F2F9] px-2.5 text-xs font-semibold text-[#20212A] transition hover:bg-[#FFF4D9] hover:text-[#B87A00]"
              >
                <Pencil className="size-3.5" /> {post.status === 'scheduled' ? 'Edit / reschedule' : 'Edit'}
              </Link>
            )}
            <button
              type="button"
              onClick={onDelete}
              disabled={deleting}
              aria-label="Delete post"
              className="flex size-8 items-center justify-center rounded-lg text-[#20212A]/35 transition hover:bg-[#FFF4F4] hover:text-[#B42318] disabled:opacity-100"
            >
              {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            </button>
          </span>
        </div>
      </div>
    </article>
  );
}

const DELIVERY_STYLE: Record<Delivery['status'], string> = {
  pending: 'text-[#20212A]/45',
  'in-progress': 'text-[#B87A00]',
  scheduled: 'text-[#2E8FE6]',
  published: 'text-[#1FA97A]',
  failed: 'text-[#B42318]',
};

/** Where the post went: each connected account, its status, and a link once it is live. */
function Deliveries({ deliveries }: { deliveries: Delivery[] }) {
  return (
    <ul className="mt-2 space-y-1">
      {deliveries.map((d) => {
        const meta = platformMeta(d.platform);
        return (
          <li key={`${d.platform}-${d.accountId}`} className="flex items-center gap-1.5 text-xs">
            <meta.Icon className="size-3.5 shrink-0" style={{ color: meta.color }} />
            <span className="min-w-0 truncate text-[#20212A]/70">{d.label}</span>
            <span className={cn('ml-auto inline-flex shrink-0 items-center gap-1 font-semibold', DELIVERY_STYLE[d.status])} title={d.error ?? undefined}>
              {d.status === 'published' ? <CheckCircle2 className="size-3.5" /> : d.status === 'failed' ? <AlertCircle className="size-3.5" /> : d.status === 'in-progress' ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {d.status === 'in-progress' ? 'Processing' : d.status.charAt(0).toUpperCase() + d.status.slice(1)}
            </span>
            {d.publicUrl && (
              <a href={d.publicUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open on ${meta.label}`} className="shrink-0 text-[#2E8FE6] hover:text-[#20212A]">
                <ExternalLink className="size-3.5" />
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A Creator Agent draft not yet turned into a post: open it in the editor to schedule it. */
function DraftCard({ draft, deleting, onDelete }: { draft: AiDraft; deleting: boolean; onDelete: () => void }) {
  return (
    <article className={cn(card, 'flex flex-col p-3 ring-1 ring-[#FF5C5C]/20')} style={{ '--accent': '#FF5C5C' } as CSSProperties}>
      <Cover media={draft.imageUrls[0] ? { url: draft.imageUrls[0], kind: /\.(mp4|mov|webm|m4v)(\?|$)/i.test(draft.imageUrls[0]) ? 'video' : 'image' } : null} alt={draft.title} />
      <div className="flex flex-1 flex-col px-2 pb-1 pt-3">
        <div className="flex items-center gap-2">
          <PlatformBadges platforms={[draft.platform]} />
          <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-[#FFECEC] px-2 py-0.5 text-[11px] font-semibold text-[#FF5C5C]">
            <Sparkles className="size-3" /> AI draft
          </span>
        </div>
        <h3 className="mt-2.5 line-clamp-1 font-semibold text-[#20212A]">{draft.title}</h3>
        <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-[#20212A]/60">{draft.body}</p>
        {draft.hashtags.length > 0 && <p className="mt-1.5 line-clamp-1 text-xs text-[#2E8FE6]">{draft.hashtags.join(' ')}</p>}
        <div className="mt-auto flex items-center gap-2" style={{ marginTop: 12 }}>
          <Link
            href={`/dashboard/posts/new?draft=${encodeURIComponent(draft.id)}`}
            className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#20212A] text-sm font-semibold text-white transition hover:bg-[#33343f] active:scale-[0.98]"
          >
            <CalendarClock className="size-4" /> Edit &amp; schedule
          </Link>
          {draft.videoProjectId && (
            <Link
              href={`/dashboard/videos/${encodeURIComponent(draft.videoProjectId)}`}
              aria-label="Open in Video Studio"
              title="Open in Video Studio"
              className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#F3E8FF] text-[#9333EA] transition hover:brightness-95"
            >
              <Clapperboard className="size-4" />
            </Link>
          )}
          <button
            type="button"
            onClick={onDelete}
            disabled={deleting}
            aria-label="Delete draft"
            title="Delete draft"
            className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#F4F2F9] text-[#20212A]/45 transition hover:bg-[#FFF4F4] hover:text-[#B42318] disabled:opacity-100"
          >
            {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
          </button>
        </div>
      </div>
    </article>
  );
}
