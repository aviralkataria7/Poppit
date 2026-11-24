import 'server-only';
import { FieldValue, Timestamp, type DocumentData, type DocumentSnapshot } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import type { Draft } from '@/lib/orchestration/types';
import { DEFAULT_OPTIONS, isEditable, isPostPlatform, type Delivery, type Post, type PostMedia, type PostOptions, type PostPlatform, type PostStatus, type PostTarget } from './types';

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
    targets: Array.isArray(d.targets) ? d.targets.filter((t: PostTarget) => t && isPostPlatform(t.platform)) : [],
    media: Array.isArray(d.media) ? d.media : [],
    options: {
      youtube: { ...DEFAULT_OPTIONS.youtube, ...(d.options?.youtube ?? {}) },
    },
    status: d.status ?? 'draft',
    scheduledAt: msOrNull(d.scheduledAt),
    timeZone: d.timeZone ?? null,
    scheduledLocal: d.scheduledLocal ?? null,
    publishVersion: typeof d.publishVersion === 'number' ? d.publishVersion : 0,
    deliveries: Array.isArray(d.deliveries)
      ? d.deliveries.filter((x: Delivery) => x && isPostPlatform(x.platform)).map((x: Delivery) => ({ ...x, externalId: x.externalId ?? null }))
      : [],
    publishedAt: msOrNull(d.publishedAt),
    mediaDeletedAt: typeof d.mediaDeletedAt === 'number' ? d.mediaDeletedAt : null,
    error: d.error ?? null,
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
  targets: PostTarget[];
  media: PostMedia[];
  options: PostOptions;
  status: PostStatus;
  scheduledAt: number | null;
  timeZone: string | null;
  scheduledLocal: { date: string; time: string } | null;
  source: 'manual' | 'ai';
  draftId: string | null;
  /** One per account it goes to (scheduled posts). */
  deliveries?: Delivery[];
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
    publishVersion: 1,
    deliveries: input.deliveries ?? [],
    publishedAt: null,
    error: null,
    createdAt: now,
    updatedAt: now,
  });
  if (input.draftId) {
    await getAdminDb().collection('users').doc(uid).collection('drafts').doc(input.draftId).update({ postId: ref.id, updatedAt: now }).catch(() => {});
  }
  return toPost(await ref.get());
}

export type PostUpdate = Pick<NewPost, 'title' | 'caption' | 'hashtags' | 'platforms' | 'targets' | 'media' | 'options' | 'status' | 'scheduledAt' | 'timeZone' | 'scheduledLocal' | 'deliveries'>;

/**
 * Updates a post that hasn't been published yet (its content and/or its schedule). Returns null if
 * it doesn't exist, isn't the user's, or can no longer be edited.
 */
export async function updatePost(uid: string, postId: string, update: PostUpdate, expectedVersion?: number): Promise<Post | null | 'locked' | 'changed'> {
  const ref = postsRef().doc(postId);
  const result = await getAdminDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || doc.get('ownerId') !== uid) return null;
    if (!isEditable({ status: doc.get('status') })) return 'locked' as const;
    // Changed by someone else (or the publish job) since it was read.
    if (expectedVersion !== undefined && (doc.get('publishVersion') ?? 0) !== expectedVersion) return 'changed' as const;
    tx.update(ref, {
      ...update,
      platform: update.platforms[0],
      scheduledAt: update.scheduledAt === null ? null : Timestamp.fromMillis(update.scheduledAt),
      // A new version: any publish job queued for the old schedule now does nothing.
      publishVersion: FieldValue.increment(1),
      deliveries: update.deliveries ?? [],
      error: null,
      updatedAt: Timestamp.now(),
    });
    return 'ok' as const;
  });
  if (result !== 'ok') return result;
  return toPost(await ref.get());
}

export async function deletePost(uid: string, postId: string): Promise<boolean | 'locked'> {
  const post = await getPost(uid, postId);
  if (!post) return false;
  // Mid-publish: it's being posted right now.
  if (post.status === 'publishing') return 'locked';
  await postsRef().doc(postId).delete();
  return true;
}

// ---- Publishing (used by the Inngest publish job, lib/inngest/publish-posts.ts) ----------------

/** Reads a post for publishing (no owner check: the job only has the post id). */
export async function getPostForPublishing(postId: string): Promise<Post | null> {
  const doc = await postsRef().doc(postId).get();
  return doc.exists ? toPost(doc) : null;
}

/**
 * Moves a scheduled post to "publishing", only if it is still scheduled at this version. This is
 * what makes a post publish at most once, even if its job runs twice or it was rescheduled.
 */
export async function claimPostForPublishing(postId: string, version: number): Promise<Post | null> {
  const ref = postsRef().doc(postId);
  const claimed = await getAdminDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || doc.get('status') !== 'scheduled' || (doc.get('publishVersion') ?? 0) !== version) return false;
    tx.update(ref, { status: 'publishing', error: null, updatedAt: Timestamp.now() });
    return true;
  });
  return claimed ? toPost(await ref.get()) : null;
}

/** Saves how publishing is going on each platform (only while this version is publishing). */
export async function saveDeliveries(postId: string, version: number, deliveries: Delivery[], finish?: { status: 'published' | 'failed'; error: string | null }) {
  const ref = postsRef().doc(postId);
  await getAdminDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || doc.get('status') !== 'publishing' || (doc.get('publishVersion') ?? 0) !== version) return;
    const now = Timestamp.now();
    tx.update(ref, {
      deliveries,
      updatedAt: now,
      ...(finish ? { status: finish.status, error: finish.error, ...(finish.status === 'published' ? { publishedAt: now } : {}) } : {}),
    });
  });
}

/** Marks a post failed (its job gave up), unless it was changed or published meanwhile. */
export async function failPost(postId: string, version: number, error: string) {
  const ref = postsRef().doc(postId);
  await getAdminDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || (doc.get('publishVersion') ?? 0) !== version) return;
    if (doc.get('status') !== 'scheduled' && doc.get('status') !== 'publishing') return;
    tx.update(ref, { status: 'failed', error: error.slice(0, 500), updatedAt: Timestamp.now() });
  });
}

/** Scheduled posts whose time has come (or is close), for the cron that makes sure each has a job. */
export async function listDueScheduledPosts(before: number, limit = 200): Promise<Pick<Post, 'id' | 'ownerId' | 'publishVersion' | 'scheduledAt'>[]> {
  const snap = await postsRef().where('status', '==', 'scheduled').get();
  return snap.docs
    .map(toPost)
    .filter((p) => p.scheduledAt !== null && p.scheduledAt <= before)
    .slice(0, limit)
    .map(({ id, ownerId, publishVersion, scheduledAt }) => ({ id, ownerId, publishVersion, scheduledAt }));
}

/** Whether the campaign belongs to the user. */
export async function ownsCampaign(uid: string, campaignId: string): Promise<boolean> {
  const doc = await getAdminDb().collection('campaigns').doc(campaignId).get();
  return doc.exists && doc.get('ownerId') === uid;
}

export type AiDraft = Pick<Draft, 'id' | 'platform' | 'type' | 'title' | 'body' | 'hashtags' | 'imageUrls' | 'createdAt' | 'videoProjectId'> & { postId: string | null };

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
        videoProjectId: typeof x.videoProjectId === 'string' ? x.videoProjectId : null,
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
    videoProjectId: typeof x.videoProjectId === 'string' ? x.videoProjectId : null,
  };
}

/** Removes an AI draft from the Posts page (marked discarded, so agents won't reuse it either). */
export async function discardAiDraft(uid: string, draftId: string): Promise<boolean> {
  const ref = getAdminDb().collection('users').doc(uid).collection('drafts').doc(draftId);
  const doc = await ref.get();
  if (!doc.exists || doc.get('status') === 'discarded') return false;
  await ref.update({ status: 'discarded', updatedAt: Timestamp.now() });
  return true;
}

/** Posts claimed for publishing more than `olderThanMs` ago that never finished (their job died). */
export async function listStuckPublishingPosts(olderThanMs: number, limit = 50): Promise<Post[]> {
  const snap = await postsRef().where('status', '==', 'publishing').get();
  const cutoff = Date.now() - olderThanMs;
  return snap.docs.map(toPost).filter((p) => p.updatedAt < cutoff).slice(0, limit);
}

/**
 * Settles a post whose publishing job died, only if it is still stuck at this version:
 * back in the queue for now (a new version, so the old job can never finish it), or marked
 * published / failed with the given deliveries.
 */
export async function resolveStuckPost(
  postId: string,
  version: number,
  next: { requeue: true } | { status: 'published' | 'failed'; error: string | null; deliveries: Delivery[] },
): Promise<Post | null> {
  const ref = postsRef().doc(postId);
  const done = await getAdminDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || doc.get('status') !== 'publishing' || (doc.get('publishVersion') ?? 0) !== version) return false;
    const now = Timestamp.now();
    if ('requeue' in next) {
      const deliveries = ((doc.get('deliveries') ?? []) as Delivery[]).map((d) => ({ ...d, status: 'scheduled' as const, externalId: null, publicUrl: null, error: null }));
      tx.update(ref, { status: 'scheduled', publishVersion: version + 1, scheduledAt: now, deliveries, error: null, updatedAt: now });
    } else {
      tx.update(ref, { status: next.status, error: next.error, deliveries: next.deliveries, updatedAt: now, ...(next.status === 'published' ? { publishedAt: now } : {}) });
    }
    return true;
  });
  return done ? toPost(await ref.get()) : null;
}
