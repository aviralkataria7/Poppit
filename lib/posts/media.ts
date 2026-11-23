import 'server-only';
import { storageFolder, uploadFile } from '@/lib/storage/imagekit';
import { isVideo, type PostMedia } from './types';
import { isLocalRun, localFile } from '@/lib/local-media';
import { isLocalFileUrl } from '@/lib/local-media-url';
import { isDriveUrl } from '@/lib/drive/links';

// Before a post is scheduled, every image and video must be a plain file stored in the user's own
// campaign folder on ImageKit. AI agent images can be lazily generated ImageKit AI URLs, external
// URLs, or files from another campaign; edited images are transformation URLs that ImageKit only
// renders on first request. The platforms download media at publish time, so those are copied (ImageKit
// fetches the final image) into a stored file first. Files already stored there are left alone.
//
// When Poppit runs on the user's computer (lib/local-media.ts), videos on the computer or in Google
// Drive are left where they are: the publish job uploads them to the platform directly.

/** Whether the URL is a stored, untransformed file in this user's campaign folder. */
export function isStoredForCampaign(url: string, uid: string, campaignId: string): boolean {
  try {
    const u = new URL(url);
    if (!u.hostname.endsWith('imagekit.io')) return false;
    if (u.searchParams.has('tr') || /\/tr:/.test(u.pathname) || /\/ik-genimg/.test(u.pathname)) return false;
    return u.pathname.includes(`/poppit/${uid}/${campaignId}/`);
  } catch {
    return false;
  }
}

const nameFor = (m: PostMedia, i: number) => {
  const base = (m.name || `post-media-${i + 1}`).replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[^\w-]+/g, '_').slice(0, 60) || `post-media-${i + 1}`;
  return `${base}.${isVideo(m) ? 'mp4' : 'jpg'}`;
};

/**
 * Returns the media with every item stored in the campaign folder (copying the ones that aren't).
 * Throws a message for the user if an item can't be copied.
 */
export async function storeMediaForCampaign(uid: string, campaignId: string, media: PostMedia[]): Promise<PostMedia[]> {
  return Promise.all(
    media.map(async (m, i) => {
      if (isStoredForCampaign(m.url, uid, campaignId)) return m;
      if (isVideo(m) && isLocalRun()) {
        if (isDriveUrl(m.url)) return m;
        if (isLocalFileUrl(m.url)) {
          if (await localFile(m.url)) return m;
          throw new Error(`Couldn’t find the video "${m.name}" on this computer. It may have been moved or renamed.`);
        }
      }
      try {
        const stored = await uploadFile({
          data: m.url, // ImageKit downloads it (for a transformation URL: the rendered result)
          name: nameFor(m, i),
          folder: storageFolder(uid, campaignId, isVideo(m) ? 'videos' : 'images'),
          tags: ['post', m.source],
        });
        return {
          ...m,
          url: stored.url,
          fileId: stored.fileId,
          width: stored.width ?? m.width,
          height: stored.height ?? m.height,
          // Keep where an edited image came from; the stored copy is now the one to publish.
          originalUrl: m.originalUrl ?? (m.source === 'edited' ? null : m.url),
        };
      } catch (error) {
        console.error(`Copying post media ${m.url} failed:`, error);
        throw new Error(`Couldn’t prepare ${isVideo(m) ? 'a video' : `image ${i + 1}`} for publishing (it may still be generating, or the link no longer works). Wait a moment and try again, or upload it again.`);
      }
    }),
  );
}
