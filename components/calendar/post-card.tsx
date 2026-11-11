'use client';

import type { CSSProperties, DragEvent } from 'react';
import { ImageOff, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Post, PostStatus } from '@/lib/posts/types';
import { platformMeta } from '@/components/posts/platforms';
import { MediaThumb } from '@/components/posts/media-thumb';
import { partsIn, timeLabel } from './time';

// A post on the calendar: a compact chip in the month view, a timed block in the week view.
// Only scheduled posts can be dragged (published and publishing ones stay put).

export const STATUS_STYLE: Record<PostStatus, { label: string; dot: string; badge: string }> = {
  scheduled: { label: 'Scheduled', dot: '#2E8FE6', badge: 'bg-[#E5F3FF] text-[#2E8FE6]' },
  publishing: { label: 'Publishing…', dot: '#E89B00', badge: 'bg-[#FFF4D9] text-[#B87A00]' },
  published: { label: 'Published', dot: '#1FA97A', badge: 'bg-[#E2F7EE] text-[#1FA97A]' },
  failed: { label: 'Failed', dot: '#B42318', badge: 'bg-[#FFF4F4] text-[#B42318]' },
  draft: { label: 'Draft', dot: '#20212A66', badge: 'bg-[#20212A]/[0.06] text-[#20212A]/60' },
};

type CardProps = {
  post: Post;
  timeZone: string;
  selected: boolean;
  saving: boolean;
  dragging: boolean;
  onSelect: () => void;
  onDragStart: (e: DragEvent) => void;
  onDragEnd: () => void;
};

function Thumb({ post, className }: { post: Post; className: string }) {
  const media = post.media[0];
  return (
    <span className={cn('relative shrink-0 overflow-hidden bg-[#F4F2F9]', className)}>
      {media ? (
        <MediaThumb media={media} width={120} className="size-full" />
      ) : (
        <span className="flex size-full items-center justify-center text-[#20212A]/25">
          <ImageOff className="size-3.5" />
        </span>
      )}
    </span>
  );
}

function Icons({ post }: { post: Post }) {
  return (
    <span className="flex shrink-0 -space-x-1">
      {post.platforms.map((p) => {
        const meta = platformMeta(p);
        return (
          <span key={p} title={meta.label} className="flex size-4 items-center justify-center rounded-full ring-1 ring-white" style={{ background: meta.tint, color: meta.color }}>
            <meta.Icon className="size-2.5" />
          </span>
        );
      })}
    </span>
  );
}

const when = (post: Post, timeZone: string) => {
  const p = partsIn(post.scheduledAt!, timeZone);
  return timeLabel(p.hour, p.minute);
};

const dragProps = (props: CardProps) => {
  const movable = props.post.status === 'scheduled' && !props.saving;
  return {
    draggable: movable,
    onDragStart: movable ? props.onDragStart : undefined,
    onDragEnd: props.onDragEnd,
  };
};

const describe = (post: Post, timeZone: string) =>
  `${post.title || 'Untitled post'}, ${STATUS_STYLE[post.status].label}, ${when(post, timeZone)}, ${post.platforms.map((p) => platformMeta(p).label).join(' and ')}`;

/** Month view (and the small-screen day list with `roomy`). */
export function PostChip(props: CardProps & { roomy?: boolean; compact?: boolean }) {
  const { post, timeZone, selected, saving, dragging, onSelect, roomy, compact } = props;
  const status = STATUS_STYLE[post.status];
  return (
    <button
      type="button"
      {...dragProps(props)}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      aria-label={describe(post, timeZone)}
      aria-pressed={selected}
      className={cn(
        'group/chip flex w-full min-w-0 items-center gap-1.5 rounded-xl bg-white p-1 text-left shadow-[0_2px_8px_-4px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.06] transition hover:-translate-y-px hover:shadow-[0_8px_16px_-10px_rgba(32,33,42,0.4)]',
        post.status === 'scheduled' && 'cursor-grab active:cursor-grabbing',
        selected && 'ring-2 ring-[#2E8FE6]',
        dragging && 'opacity-40',
        roomy && 'gap-3 p-2',
      )}
    >
      <Thumb post={post} className={roomy ? 'size-12 rounded-lg' : compact ? 'hidden size-7 rounded-lg xl:block' : 'size-7 rounded-lg'} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1">
          <span className="size-1.5 shrink-0 rounded-full" style={{ background: status.dot }} />
          <span className="truncate text-[10px] font-semibold text-[#20212A]/50">{when(post, timeZone)}</span>
          {saving && <Loader2 className="size-3 shrink-0 animate-spin text-[#2E8FE6]" />}
        </span>
        <span className={cn('block truncate font-semibold text-[#20212A]', roomy ? 'text-sm' : 'text-[11px] leading-tight')}>{post.title || post.caption || 'Untitled post'}</span>
      </span>
      {/* Narrow cells (preview open): the thumbnail and title matter more than the icons. */}
      {!compact && <Icons post={post} />}
    </button>
  );
}

/** Week view: a block at the post's time. */
export function PostBlock(props: CardProps & { style: CSSProperties }) {
  const { post, timeZone, selected, saving, dragging, onSelect, style } = props;
  const status = STATUS_STYLE[post.status];
  return (
    <button
      type="button"
      {...dragProps(props)}
      onClick={onSelect}
      aria-label={describe(post, timeZone)}
      aria-pressed={selected}
      style={{ ...style, borderLeftColor: status.dot }}
      className={cn(
        'absolute inset-x-1 z-10 flex h-14 min-w-0 items-center gap-2 overflow-hidden rounded-xl border-l-[3px] bg-white p-1.5 text-left shadow-[0_6px_16px_-10px_rgba(32,33,42,0.5)] ring-1 ring-[#20212A]/[0.06] transition hover:z-20 hover:shadow-[0_12px_24px_-12px_rgba(32,33,42,0.55)]',
        post.status === 'scheduled' && 'cursor-grab active:cursor-grabbing',
        selected && 'z-20 ring-2 ring-[#2E8FE6]',
        dragging && 'opacity-40',
      )}
    >
      <Thumb post={post} className="size-10 rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-[10px] font-semibold text-[#20212A]/50">
          {when(post, timeZone)}
          {saving && <Loader2 className="size-3 animate-spin text-[#2E8FE6]" />}
        </span>
        <span className="block truncate text-xs font-semibold text-[#20212A]">{post.title || post.caption || 'Untitled post'}</span>
        <span className="mt-0.5 block">
          <Icons post={post} />
        </span>
      </span>
    </button>
  );
}
