'use client';

import { Play } from 'lucide-react';
import { cn } from '@/lib/utils';
import { thumbnail, videoPoster, videoPreviewSrc } from '@/lib/imagekit/transformations';
import { isVideo, type PostMedia } from '@/lib/posts/types';
import { driveThumb, isDriveUrl } from '@/lib/drive/links';
import { isLocalFileUrl, localPreviewSrc } from '@/lib/local-media-url';

/** Where the browser loads a post video: files on this computer go through Poppit. */
const videoSrc = (url: string) => (isLocalFileUrl(url) ? localPreviewSrc(url) : videoPreviewSrc(url));

/**
 * A post image or video. Videos show ImageKit's still frame with a play badge; with `playable`
 * they play inline (muted, looping), as in the previews.
 */
export function MediaThumb({ media, width, className, playable = false }: { media: Pick<PostMedia, 'url' | 'name' | 'kind'>; width: number; className?: string; playable?: boolean }) {
  if (isVideo(media)) {
    // Drive videos can't be played from the page; their Drive thumbnail stands in.
    const poster = (isDriveUrl(media.url) ? driveThumb(media.url) : videoPoster(media.url, width)) ?? undefined;
    if (playable) {
      return <video src={videoSrc(media.url)} poster={poster} muted loop playsInline autoPlay controls={false} className={cn('bg-black object-cover', className)} aria-label={media.name} />;
    }
    return (
      <span className={cn('relative block bg-black', className)}>
        {poster ? (
          // eslint-disable-next-line @next/next/no-img-element -- ImageKit video thumbnail
          <img src={poster} alt={media.name} loading="lazy" className="size-full object-cover" />
        ) : (
          <video src={videoSrc(media.url)} muted playsInline preload="metadata" className="size-full object-cover" aria-label={media.name} />
        )}
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex size-9 items-center justify-center rounded-full bg-black/55 text-white">
            <Play className="ml-0.5 size-4 fill-current" />
          </span>
        </span>
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- ImageKit URL, resized by ImageKit
  return <img src={isLocalFileUrl(media.url) ? localPreviewSrc(media.url) : thumbnail(media.url, width)} alt={media.name} loading="lazy" className={cn('object-cover', className)} />;
}
