import 'server-only';
import { Timestamp, type DocumentData, type DocumentSnapshot } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import type { Draft } from '@/lib/orchestration/types';
import { isEditable, isPostPlatform, type Post, type PostMedia, type PostPlatform, type PostStatus } from './types';

// Server-only storage for posts (top-level `posts` collection, scoped by campaign and owner), plus
// the AI drafts the Creator Agent saved, for the Posts page.

const postsRef = () => getAdminDb().collection('posts');
const ms = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : 0);
const msOrNull = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : null);

function toPost(doc: DocumentSnapshot<DocumentData>): Post {
  const d = doc.data() ?? {};
  const listed: string[] = Array.isArray(d.platforms) && d.platforms.length ? d.platforms : d.platform ? [d.platform] : [];
  const supported = listed.filter(isPostPlatform);
  const platforms: PostPlatform[] = supported.length ? supported : ['instagram'];
  return {
    id: doc.id,
    ownerId: d.ownerId ?? '',
    campaignId: d.campaignId ?? '',
    title: d.title ?? '',
    caption: d.caption ?? '',
    hashtags: Array.isArray(d.hashtags) ? d.hashtags : [],
    platforms,
    media: Array.isArray(d.media) ? d.media : [],
    status: d.status ?? 'draft',
    scheduledAt: msOrNull(d.scheduledAt),
    timeZone: d.timeZone ?? null,
    scheduledLocal: d.scheduledLocal ?? null,
    source: d.source === 'ai' ? 'ai' : 'manual',
    draftId: d.draftId ?? null,
    createdAt: ms(d.createdAt),
    updatedAt: ms(d.updatedAt),
  };
}

/** The campaign's posts, newest first (sorted in memory: no composite index needed). */
export async function listCampaignPosts(uid: string, campaignId: string): Promise<Post[]> {
  const snap = await postsRef().where('campaignId', '==', campaignId).get();
  return snap.docs
    .map(toPost)
    .filter((p) => !p.ownerId || p.ownerId === uid)
    .sort((a, b) => (b.scheduledAt ?? b.createdAt) - (a.scheduledAt ?? a.createdAt));
}

export async function getPost(uid: string, postId: string): Promise<Post | null> {
  const doc = await postsRef().doc(postId).get();
  if (!doc.exists) return null;
  const post = toPost(doc);
  return post.ownerId === uid ? post : null;
}

export type NewPost = {
  campaignId: string;
  title: string;
  caption: string;
  hashtags: string[];
  platforms: PostPlatform[];
  media: PostMedia[];
  status: PostStatus;
  scheduledAt: number | null;
  timeZone: string | null;
  scheduledLocal: { date: string; time: string } | null;
  source: 'manual' | 'ai';
  draftId: string | null;
};

/** Saves a new post. If it came from an AI draft, the draft is linked to it. */
export async function createPost(uid: string, input: NewPost): Promise<Post> {
  const now = Timestamp.now();
  const ref = postsRef().doc();
  await ref.set({
    ownerId: uid,
    ...input,
    platform: input.platforms[0],
    scheduledAt: input.scheduledAt === null ? null : Timestamp.fromMillis(input.scheduledAt),
    createdAt: now,
    updatedAt: now,
  });
  if (input.draftId) {
    await getAdminDb().collection('users').doc(uid).collection('drafts').doc(input.draftId).update({ postId: ref.id, updatedAt: now }).catch(() => {});
  }
  return toPost(await ref.get());
}

export type PostUpdate = Pick<NewPost, 'title' | 'caption' | 'hashtags' | 'platforms' | 'media' | 'status' | 'scheduledAt' | 'timeZone' | 'scheduledLocal'>;

/**
 * Updates a post that hasn't been published yet (its content and/or its schedule). Returns null if
 * it doesn't exist, isn't the user's, or can no longer be edited.
 */
export async function updatePost(uid: string, postId: string, update: PostUpdate): Promise<Post | null | 'locked'> {
  const ref = postsRef().doc(postId);
  const result = await getAdminDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || doc.get('ownerId') !== uid) return null;
    if (!isEditable({ status: doc.get('status') })) return 'locked' as const;
    tx.update(ref, {
      ...update,
      platform: update.platforms[0],
      scheduledAt: update.scheduledAt === null ? null : Timestamp.fromMillis(update.scheduledAt),
      updatedAt: Timestamp.now(),
    });
    return 'ok' as const;
  });
  if (result !== 'ok') return result;
  return toPost(await ref.get());
}

export async function deletePost(uid: string, postId: string): Promise<boolean> {
  const post = await getPost(uid, postId);
  if (!post) return false;
  await postsRef().doc(postId).delete();
  return true;
}

/** Whether the campaign belongs to the user. */
export async function ownsCampaign(uid: string, campaignId: string): Promise<boolean> {
  const doc = await getAdminDb().collection('campaigns').doc(campaignId).get();
  return doc.exists && doc.get('ownerId') === uid;
}

export type AiDraft = Pick<Draft, 'id' | 'platform' | 'type' | 'title' | 'body' | 'hashtags' | 'imageUrls' | 'createdAt'> & { postId: string | null };

/** The Creator Agent's drafts for a campaign that haven't become posts yet, newest first. */
export async function listCampaignAiDrafts(uid: string, campaignId: string): Promise<AiDraft[]> {
  const snap = await getAdminDb().collection('users').doc(uid).collection('drafts').where('campaignId', '==', campaignId).get();
  return snap.docs
    .map((d) => {
      const x = d.data();
      return {
        id: d.id,
        platform: x.platform ?? 'other',
        type: x.type ?? 'post',
        title: x.title ?? '',
        body: x.body ?? '',
        hashtags: Array.isArray(x.hashtags) ? x.hashtags : [],
        imageUrls: Array.isArray(x.imageUrls) ? x.imageUrls : [],
        createdAt: ms(x.createdAt),
        postId: x.postId ?? null,
        status: x.status,
      };
    })
    .filter((d) => d.status !== 'discarded' && !d.postId)
    .map(({ status: _status, ...d }) => d)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function getAiDraft(uid: string, draftId: string): Promise<AiDraft | null> {
  const doc = await getAdminDb().collection('users').doc(uid).collection('drafts').doc(draftId).get();
  if (!doc.exists || doc.get('status') === 'discarded') return null;
  const x = doc.data()!;
  return {
    id: doc.id,
    platform: x.platform ?? 'other',
    type: x.type ?? 'post',
    title: x.title ?? '',
    body: x.body ?? '',
    hashtags: Array.isArray(x.hashtags) ? x.hashtags : [],
    imageUrls: Array.isArray(x.imageUrls) ? x.imageUrls : [],
    createdAt: ms(x.createdAt),
    postId: x.postId ?? null,
  };
}
