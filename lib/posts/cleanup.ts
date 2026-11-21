import 'server-only';
import { getAdminDb } from '@/lib/firebase-admin';
import { deleteStoredFile } from '@/lib/storage/imagekit';
import { getPostForPublishing, listCampaignAiDrafts, listCampaignPosts } from './store';

// Once a post is live on every account it was meant for, its stored media (the video or images
// Poppit kept on ImageKit so the platform could download them) is deleted, so storage doesn't fill
// up with files that have done their job. The originals stay where they came from (the user's
// computer or Google Drive), and the published post on Instagram / YouTube is unaffected.
//
// A file is kept while anything still needs it: another post that hasn't published yet, or an AI
// draft that hasn't been posted. Posts with any failed or unfinished account keep their media, so
// they can be retried.

/** Whether the URL is a file Poppit stored for this user (never someone else's or an external link). */
function isUsersStoredFile(url: string, uid: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname.endsWith('imagekit.io') && u.pathname.includes(`/poppit/${uid}/`) && !u.searchParams.has('tr') && !/\/tr:/.test(u.pathname);
  } catch {
    return false;
  }
}

/** Deletes a published post's stored media that nothing else needs. Returns how many files were deleted. */
export async function deletePublishedMedia(postId: string): Promise<number> {
  const post = await getPostForPublishing(postId);
  if (!post || post.status !== 'published') return 0;
  if (!post.deliveries.length || post.deliveries.some((d) => d.status !== 'published')) return 0;

  const candidates = post.media.filter((m) => isUsersStoredFile(m.url, post.ownerId));
  if (!candidates.length) return 0;

  // Still needed by another post that isn't published yet, or by an AI draft not yet posted.
  const [posts, drafts] = await Promise.all([listCampaignPosts(post.ownerId, post.campaignId), listCampaignAiDrafts(post.ownerId, post.campaignId)]);
  const inUse = new Set<string>();
  for (const p of posts) if (p.id !== post.id && p.status !== 'published') for (const m of p.media) inUse.add(m.url);
  for (const d of drafts) if (d.id !== post.draftId) for (const url of d.imageUrls) inUse.add(url);

  const library = getAdminDb().collection('users').doc(post.ownerId).collection('media');
  let deleted = 0;
  for (const m of candidates) {
    if (inUse.has(m.url)) continue;
    // The library record may know the file id when the post doesn't (browser uploads).
    const records = await library.where('url', '==', m.url).get();
    const fileId = m.fileId ?? (records.docs.map((d) => d.get('fileId')).find((id): id is string => typeof id === 'string' && !!id) || null);
    try {
      if (await deleteStoredFile({ url: m.url, fileId })) deleted++;
    } catch (error) {
      console.error(`Deleting published media ${m.url} failed:`, error);
      continue;
    }
    // Gone from storage, so gone from the Media library too.
    await Promise.all(records.docs.map((d) => d.ref.update({ hidden: true, deletedAfterPublish: true }))).catch(() => {});
  }
  if (deleted) await getAdminDb().collection('posts').doc(post.id).update({ mediaDeletedAt: Date.now() }).catch(() => {});
  return deleted;
}
