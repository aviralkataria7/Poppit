import 'server-only';
import { publishDirect } from '@/lib/social/publish';
import { inngest } from '@/lib/inngest/client';
import { claimPostForPublishing, getPostForPublishing, listDueScheduledPosts, saveDeliveries } from './store';
import type { Delivery, Post, PostPlatform, PostTarget } from './types';

// Publishing posts to the user's directly connected accounts (lib/social/publish.ts).
//
//   queuePublish        when a post is scheduled: an Inngest event for its time
//   publishTarget       at the post's time (Inngest job): publish on one account
//   ensurePublishJobs   cron safety net: every post due soon has a job

export const POST_PUBLISH_EVENT = 'post/publish';
export type PostPublishData = { uid: string; postId: string; version: number; scheduledAt: number };

/** One event per post version: sending it again (same id) is ignored by Inngest. */
export const toPublishEvent = (data: PostPublishData) => ({ name: POST_PUBLISH_EVENT, id: `post-${data.postId}-v${data.version}`, data });
/** For a post whose job was lost (no worker running at the time): a fresh id. Claiming still allows one run. */
const toRepublishEvent = (data: PostPublishData) => ({ ...toPublishEvent(data), id: `post-${data.postId}-v${data.version}-resend-${Date.now()}` });

/** Queues the job that publishes a scheduled post at its time. */
export async function queuePublish(post: Pick<Post, 'id' | 'ownerId' | 'status' | 'publishVersion' | 'scheduledAt'>) {
  if (post.status !== 'scheduled' || post.scheduledAt === null) return;
  await inngest.send(toPublishEvent({ uid: post.ownerId, postId: post.id, version: post.publishVersion, scheduledAt: post.scheduledAt }));
}

/**
 * Makes sure every scheduled post has a job: posts due within `horizonMs` get their event sent
 * (deduplicated by id), and overdue ones (a job that never ran) get a fresh one.
 */
export async function ensurePublishJobs(horizonMs = 15 * 60_000): Promise<number> {
  const now = Date.now();
  const due = await listDueScheduledPosts(now + horizonMs);
  if (!due.length) return 0;
  const events = due.map((p) => {
    const data = { uid: p.ownerId, postId: p.id, version: p.publishVersion, scheduledAt: p.scheduledAt! };
    return p.scheduledAt! < now - 2 * 60_000 ? toRepublishEvent(data) : toPublishEvent(data);
  });
  await inngest.send(events);
  return events.length;
}

export async function claimForPublishing(postId: string, version: number): Promise<Post | null> {
  return claimPostForPublishing(postId, version);
}

const PLATFORM_NAMES: Record<PostPlatform, string> = { instagram: 'Instagram', youtube: 'YouTube' };
/** e.g. "Instagram (@brand)", so two platforms with the same handle can be told apart. */
const where = (d: Pick<Delivery, 'platform' | 'label'>) => `${PLATFORM_NAMES[d.platform]} (${d.label})`;

/** The text that's posted: the caption with the hashtags after it. */
export const postText = (post: Pick<Post, 'caption' | 'hashtags'>) => [post.caption.trim(), post.hashtags.join(' ')].filter(Boolean).join('\n\n');

export const isSettled = (d: Delivery) => d.status === 'published' || d.status === 'failed';

/** Deliveries for a newly scheduled post: one per account, waiting for its time. */
export const scheduledDeliveries = (targets: PostTarget[]): Delivery[] =>
  targets.map((t) => ({ platform: t.platform, accountId: t.accountId, label: t.label, status: 'scheduled', externalId: null, publicUrl: null, error: null }));

/** Publishes the post on one connected account. Never throws. */
export async function publishTarget(post: Post, target: PostTarget): Promise<Delivery> {
  const r = await publishDirect(post.ownerId, post, target);
  return { platform: target.platform, accountId: target.accountId, label: target.label, status: r.status, externalId: r.externalId, publicUrl: r.publicUrl, error: r.error };
}

/** The post's final status from its deliveries. */
export function outcome(deliveries: Delivery[]): { status: 'published' | 'failed'; error: string | null } {
  const failed = deliveries.filter((d) => d.status === 'failed');
  const pending = deliveries.filter((d) => !isSettled(d));
  if (failed.length === deliveries.length) {
    return { status: 'failed', error: failed.map((d) => `${where(d)}: ${d.error ?? 'failed'}`).join(' · ') };
  }
  const notes = [
    ...failed.map((d) => `${where(d)} failed: ${d.error ?? 'unknown error'}`),
    ...pending.map((d) => `${where(d)} didn’t finish`),
  ];
  return { status: 'published', error: notes.length ? notes.join(' · ') : null };
}

export { getPostForPublishing, saveDeliveries };
