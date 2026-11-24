import 'server-only';
import { getAdminDb } from '@/lib/firebase-admin';
import { deleteStoredFile } from '@/lib/storage/imagekit';
import { deleteFirebaseFile, firebaseStoragePath } from '@/lib/storage/firebase';
import { getPostForPublishing, listCampaignAiDrafts, listCampaignPosts } from './store';
import { mkdir, rename, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isLocalFileUrl } from '@/lib/local-media-url';
import { localFile } from '@/lib/local-media';

// Once a post is live on every account it was meant for, its stored media (the video or images
// Poppit kept on ImageKit or Firebase Storage so the platform could download them) is deleted, so
// storage doesn't fill up with files that have done their job. That includes the user's own stored
// file a post's media was copied from. The originals stay where they came from (the user's
// computer or Google Drive), and the published post on Instagram / YouTube is unaffected.
//
// When Poppit runs locally and a post was published straight from a file on the computer, that
// file is moved to the Trash (not deleted outright, so it can still be put back).
//
// A file is kept while anything still needs it: another post that hasn't published yet, or an AI
// draft that hasn't been posted. Posts with any failed or unfinished account keep their media, so
// they can be retried.

/** Whether the URL is a file Poppit stored for this user (never someone else's or an external link). */
function isUsersStoredFile(url: string | null | undefined, uid: string, campaignId?: string): url is string {
  if (!url) return false;
  const folder = campaignId ? `poppit/${uid}/${campaignId}/` : `poppit/${uid}/`;
  const path = firebaseStoragePath(url);
  if (path) return path.startsWith(folder);
  try {
    const u = new URL(url);
    return u.hostname.endsWith('imagekit.io') && u.pathname.includes(`/${folder}`) && !u.searchParams.has('tr') && !/\/tr:/.test(u.pathname);
  } catch {
    return false;
  }
}

/** Deletes a published post's stored media that nothing else needs. Returns how many files were deleted. */
export async function deletePublishedMedia(postId: string): Promise<number> {
  const post = await getPostForPublishing(postId);
  if (!post || post.status !== 'published') return 0;
  if (!post.deliveries.length || post.deliveries.some((d) => d.status !== 'published')) return 0;

  // The file that was published, and the stored file in this campaign it was copied from (if any;
  // one from another campaign may still be used there).
  const seen = new Set<string>();
  const candidates = post.media
    .flatMap((m) => [
      ...(isUsersStoredFile(m.url, post.ownerId) ? [{ url: m.url, fileId: m.fileId }] : []),
      ...(isUsersStoredFile(m.originalUrl, post.ownerId, post.campaignId) ? [{ url: m.originalUrl, fileId: null }] : []),
    ])
    .filter((m) => !seen.has(m.url) && !!seen.add(m.url));
  const localUrls = [...new Set(post.media.map((m) => m.url).filter((url) => isLocalFileUrl(url)))];
  if (!candidates.length && !localUrls.length) return 0;

  // Still needed by another post that isn't published yet, or by an AI draft not yet posted.
  const [posts, drafts] = await Promise.all([listCampaignPosts(post.ownerId, post.campaignId), listCampaignAiDrafts(post.ownerId, post.campaignId)]);
  const inUse = new Set<string>();
  for (const p of posts) if (p.id !== post.id && p.status !== 'published') for (const m of p.media) for (const url of [m.url, m.originalUrl]) if (url) inUse.add(url);
  for (const d of drafts) if (d.id !== post.draftId) for (const url of d.imageUrls) inUse.add(url);

  const library = getAdminDb().collection('users').doc(post.ownerId).collection('media');
  let deleted = 0;
  for (const m of candidates) {
    if (inUse.has(m.url)) continue;
    // The library record may know the file id when the post doesn't (browser uploads).
    const records = await library.where('url', '==', m.url).get();
    const fileId = m.fileId ?? (records.docs.map((d) => d.get('fileId')).find((id): id is string => typeof id === 'string' && !!id) || null);
    try {
      const gone = firebaseStoragePath(m.url) ? await deleteFirebaseFile(m.url) : await deleteStoredFile({ url: m.url, fileId });
      if (gone) deleted++;
    } catch (error) {
      console.error(`Deleting published media ${m.url} failed:`, error);
      continue;
    }
    // Gone from storage, so gone from the Media library too.
    await Promise.all(records.docs.map((d) => d.ref.update({ hidden: true, deletedAfterPublish: true }))).catch(() => {});
  }
  deleted += await trashLocalFiles(post.ownerId, post.id, localUrls);
  if (deleted) await getAdminDb().collection('posts').doc(post.id).update({ mediaDeletedAt: Date.now() }).catch(() => {});
  return deleted;
}

/** Posts that may still publish (so their files must stay). */
const UNFINISHED = ['draft', 'scheduled', 'publishing', 'failed'];

/** Moves published files on this computer to the Trash, unless another unfinished post uses them. */
async function trashLocalFiles(uid: string, postId: string, urls: string[]): Promise<number> {
  if (!urls.length) return 0;
  const others = await getAdminDb().collection('posts').where('ownerId', '==', uid).where('status', 'in', UNFINISHED).get();
  const inUse = new Set<string>();
  for (const d of others.docs) if (d.id !== postId) for (const m of (d.get('media') ?? []) as { url?: string }[]) if (m.url) inUse.add(m.url);

  const trash = path.join(os.homedir(), '.Trash');
  let moved = 0;
  for (const url of urls) {
    if (inUse.has(url)) continue;
    const file = await localFile(url); // null when not running locally, outside the home folder, or already gone
    if (!file) continue;
    try {
      await mkdir(trash, { recursive: true });
      const ext = path.extname(file.name);
      let target = path.join(trash, file.name);
      for (let i = 2; await stat(target).then(() => true, () => false); i++) target = path.join(trash, `${path.basename(file.name, ext)} ${i}${ext}`);
      await rename(file.path, target);
      moved++;
    } catch (error) {
      console.error(`Moving published file ${file.path} to the Trash failed:`, error);
    }
  }
  return moved;
}
