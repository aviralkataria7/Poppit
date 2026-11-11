'use client';

import { Bookmark, Heart, ImageIcon, MessageCircle, MoreHorizontal, Music2, Plus, Send, Share2, ThumbsUp, Video } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { PostMedia, PostPlatform } from '@/lib/posts/types';
import { MediaThumb } from './media-thumb';

// Live previews of a post as each platform shows it. They update as the user types, picks images
// or saves an edit, so the editor always shows the real result. Videos play muted, on a loop.

export type PreviewData = {
  title: string;
  caption: string;
  hashtags: string[];
  media: PostMedia | null;
  /** Shown as the account name. */
  account: string;
};

const handleOf = (account: string) => account.toLowerCase().replace(/[^a-z0-9._]+/g, '') || 'yourbrand';

function Avatar({ account, className }: { account: string; className?: string }) {
  return (
    <span className={cn('flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#FFB74D] via-[#E1306C] to-[#7C5CFF] font-bold text-white', className)}>
      {account.trim().charAt(0).toUpperCase() || 'P'}
    </span>
  );
}

function Picture({ media, className, width, empty = 'Your image' }: { media: PostMedia | null; className?: string; width: number; empty?: string }) {
  if (!media) {
    return (
      <div className={cn('flex flex-col items-center justify-center gap-1.5 bg-[#F4F2F9] text-[#20212A]/30', className)}>
        {empty === 'Your video' ? <Video className="size-8" /> : <ImageIcon className="size-8" />}
        <span className="text-xs font-medium">{empty}</span>
      </div>
    );
  }
  return <MediaThumb media={media} width={width} playable className={className} />;
}

/** Caption text with hashtags highlighted. */
function Caption({ text, hashtags, tagClass }: { text: string; hashtags: string[]; tagClass: string }) {
  return (
    <>
      {text}
      {hashtags.length > 0 && (
        <>
          {text ? ' ' : ''}
          <span className={tagClass}>{hashtags.join(' ')}</span>
        </>
      )}
    </>
  );
}

function InstagramPreview({ data }: { data: PreviewData }) {
  const handle = handleOf(data.account);
  return (
    <div className="overflow-hidden rounded-2xl bg-white text-[13px] text-[#262626] ring-1 ring-black/10">
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <Avatar account={data.account} className="size-8 text-sm ring-2 ring-[#E1306C]/40 ring-offset-1" />
        <span className="font-semibold">{handle}</span>
        <MoreHorizontal className="ml-auto size-4" />
      </div>
      <Picture media={data.media} width={720} className="aspect-[4/5] w-full" />
      <div className="flex items-center gap-3.5 px-3 pt-2.5">
        <Heart className="size-5" />
        <MessageCircle className="size-5" />
        <Send className="size-5" />
        <Bookmark className="ml-auto size-5" />
      </div>
      <p className="px-3 pt-2 font-semibold">1,284 likes</p>
      <p className="whitespace-pre-line px-3 pb-3 pt-1 leading-snug">
        <span className="font-semibold">{handle}</span>{' '}
        <Caption text={data.caption || 'Your caption appears here.'} hashtags={data.hashtags} tagClass="text-[#00376B]" />
      </p>
    </div>
  );
}

function YouTubePreview({ data }: { data: PreviewData }) {
  return (
    <div className="overflow-hidden rounded-2xl bg-white text-[#0F0F0F] ring-1 ring-black/10">
      <div className="relative">
        <Picture media={data.media} width={960} empty="Your video" className="aspect-video w-full" />
        <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 text-[11px] font-semibold text-white">0:45</span>
      </div>
      <div className="flex gap-3 p-3">
        <Avatar account={data.account} className="size-9 text-sm" />
        <div className="min-w-0">
          {data.hashtags.length > 0 && <p className="truncate text-[11px] text-[#065FD4]">{data.hashtags.slice(0, 3).join(' ')}</p>}
          <p className={cn('line-clamp-2 text-[14px] font-semibold leading-snug', !data.title && 'text-[#0F0F0F]/40')}>{data.title || 'Your video title (required for YouTube)'}</p>
          <p className="mt-0.5 text-[12px] text-[#606060]">{data.account || 'Your channel'} · 12K views · just now</p>
        </div>
      </div>
      <div className="mx-3 mb-3 rounded-xl bg-[#F2F2F2] p-2.5 text-[12px] leading-snug">
        <p className="mb-1 flex items-center gap-2 font-semibold">
          <ThumbsUp className="size-3.5" /> Description
        </p>
        <p className="line-clamp-4 whitespace-pre-line text-[#0F0F0F]/80">
          <Caption text={data.caption || 'Your description appears here.'} hashtags={data.hashtags} tagClass="text-[#065FD4]" />
        </p>
      </div>
    </div>
  );
}

export function PlatformPreview({ platform, data }: { platform: PostPlatform; data: PreviewData }) {
  if (platform === 'youtube') return <YouTubePreview data={data} />;
  return <InstagramPreview data={data} />;
}
