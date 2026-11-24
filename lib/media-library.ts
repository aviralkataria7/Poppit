import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { listCampaignAiDrafts, listCampaignPosts } from '@/lib/posts/store';
import { listCampaignArtifacts } from '@/lib/orchestration/store';
import type { PostMedia } from '@/lib/posts/types';

// The media library: every image and video in a campaign, in one place.
//   users/{uid}/media/{id}  { campaignId, url, fileId, name, kind, source, width, height, createdAt }
// Uploads, AI images and edits are recorded here when they are made. The library also shows media
// that only exists inside posts, AI drafts or the agents' artifacts (older items), without
// duplicates. Removing an item hides it from the library; files used in posts stay.

export type LibraryItem = {
  id: string;
  url: string;
  name: string;
  kind: 'image' | 'video';
  source: 'upload' | 'generated' | 'edited' | 'agent';
  width: number | null;
  height: number | null;
  createdAt: number;
  /** Where else it is used. */
  usedIn: number;
  /** Only recorded items can be removed (others live inside posts or drafts). */
  removable: boolean;
};

const ref = (uid: string) => getAdminDb().collection('users').doc(uid).collection('media');
const VIDEO = /\.(mp4|mov|webm|m4v)(\?|$)/i;

/** Records a new media item (never throws: the upload itself already succeeded). */
export async function recordMedia(
  uid: string,
  campaignId: string | null,
  media: Pick<PostMedia, 'url' | 'fileId' | 'name' | 'source' | 'width' | 'height'> & { kind?: 'image' | 'video'; driveId?: string },
) {
  try {
    await ref(uid).add({
      campaignId,
      url: media.url,
      fileId: media.fileId ?? null,
      name: media.name.slice(0, 200),
      kind: media.kind ?? (VIDEO.test(media.url) ? 'video' : 'image'),
      source: media.source,
      width: media.width ?? null,
      height: media.height ?? null,
      hidden: false,
      ...(media.driveId ? { driveId: media.driveId } : {}),
      createdAt: Timestamp.now(),
    });
  } catch (error) {
    console.error('Recording media failed:', error);
  }
}

export async function listLibrary(uid: string, campaignId: string): Promise<LibraryItem[]> {
  const [records, posts, drafts, artifacts] = await Promise.all([
    ref(uid).where('campaignId', '==', campaignId).get(),
    listCampaignPosts(uid, campaignId),
    listCampaignAiDrafts(uid, campaignId),
    listCampaignArtifacts(uid, campaignId).catch(() => []),
  ]);
  const usage = new Map<string, number>();
  for (const p of posts) for (const m of p.media) usage.set(m.url, (usage.get(m.url) ?? 0) + 1);

  const byUrl = new Map<string, LibraryItem>();
  const hidden = new Set<string>();
  for (const d of records.docs) {
    const x = d.data();
    if (x.hidden) {
      hidden.add(x.url);
      continue;
    }
    byUrl.set(x.url, {
      id: d.id,
      url: x.url,
      name: x.name ?? 'media',
      kind: x.kind === 'video' ? 'video' : 'image',
      source: x.source ?? 'upload',
      width: x.width ?? null,
      height: x.height ?? null,
      createdAt: (x.createdAt as Timestamp | undefined)?.toMillis() ?? 0,
      usedIn: 0,
      removable: true,
    });
  }
  const add = (url: string, item: Omit<LibraryItem, 'url' | 'usedIn' | 'removable' | 'id'>) => {
    if (!url || byUrl.has(url) || hidden.has(url)) return;
    byUrl.set(url, { id: `x-${byUrl.size}`, url, usedIn: 0, removable: false, ...item });
  };
  // A published post's media has done its job (stored copies are deleted after publishing, see
  // lib/posts/cleanup.ts), so only media of posts that haven't published yet is listed.
  for (const p of posts) if (p.status !== 'published' && !p.mediaDeletedAt) for (const m of p.media) add(m.url, { name: m.name, kind: m.kind === 'video' ? 'video' : 'image', source: m.source, width: m.width, height: m.height, createdAt: p.createdAt });
  for (const d of drafts) for (const url of d.imageUrls) add(url, { name: d.title || 'AI image', kind: 'image', source: 'agent', width: null, height: null, createdAt: d.createdAt });
  for (const a of artifacts) if (a.type === 'image' && a.url) add(a.url, { name: a.name, kind: 'image', source: 'agent', width: null, height: null, createdAt: a.createdAt ?? 0 });

  return [...byUrl.values()].map((i) => ({ ...i, usedIn: usage.get(i.url) ?? 0 })).sort((a, b) => b.createdAt - a.createdAt);
}

/** Hides an item from the library (the file stays; posts that use it keep working). */
export async function hideMedia(uid: string, id: string): Promise<boolean> {
  const doc = await ref(uid).doc(id).get();
  if (!doc.exists) return false;
  await doc.ref.update({ hidden: true });
  return true;
}
