import 'server-only';
import { createPost, deletePost, getPost, updatePost } from './store';
import { validatePost, type PostBody } from './validate';
import { storeMediaForCampaign } from './media';
import { queuePublish, scheduledDeliveries } from './publish';
import { isEditable, type Delivery, type Post } from './types';

// Saving posts, shared by the Posts page (POST/PATCH/DELETE /api/posts) and the Scheduler Agent
// (schedule_post), so a post is scheduled the same way whoever schedules it:
//
//   validate → copy media into the campaign's storage → save the post (one delivery per connected
//   account) → queue the job that publishes it at its time.
//
// Rescheduling, unscheduling (saving as a draft) and deleting need nothing else: every save bumps
// the post's publishVersion, so a job queued for an older version does nothing.

export type SaveResult = { ok: true; post: Post } | { ok: false; error: string; status: number };

const fail = (error: string, status: number): SaveResult => ({ ok: false, error, status });
const message = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/**
 * Creates (no postId) or updates a post. `campaignId` is the active campaign (new posts) or the
 * post's own campaign (edits are checked against it).
 */
export async function savePost(
  uid: string,
  input: { campaignId: string; body: PostBody; postId?: string; source?: 'manual' | 'ai'; draftId?: string | null },
): Promise<SaveResult> {
  const existing = input.postId ? await getPost(uid, input.postId) : null;
  if (input.postId && !existing) return fail('Post not found.', 404);
  if (existing && !isEditable(existing)) return fail('This post is being published or has been published, so it can’t be changed.', 409);
  const campaignId = existing?.campaignId ?? input.campaignId;

  const checked = await validatePost(uid, input.body);
  if ('error' in checked) return fail(checked.error, 400);
  let post = checked.post;

  // Scheduling: media goes into the campaign's storage so it's still there at publishing time.
  let deliveries: Delivery[] = [];
  if (post.status === 'scheduled') {
    try {
      post = { ...post, media: await storeMediaForCampaign(uid, campaignId, post.media) };
    } catch (error) {
      return fail(message(error, 'Couldn’t prepare the media for publishing.'), 400);
    }
    deliveries = scheduledDeliveries(post.targets);
  }

  try {
    if (existing) {
      const updated = await updatePost(uid, existing.id, { ...post, deliveries }, existing.publishVersion);
      if (updated === null) return fail('Post not found.', 404);
      if (updated === 'locked' || updated === 'changed') return fail('The post changed while you were editing it (it may be publishing). Reload and try again.', 409);
      await queuePublish(updated).catch((error) => console.error(`Queuing post ${updated.id} failed:`, error));
      return { ok: true, post: updated };
    }
    const created = await createPost(uid, { ...post, campaignId, source: input.source ?? 'manual', draftId: input.draftId ?? null, deliveries });
    // If the event can't be sent now, the cron and the worker's heal loop send it later.
    await queuePublish(created).catch((error) => console.error(`Queuing post ${created.id} failed:`, error));
    return { ok: true, post: created };
  } catch (error) {
    console.error('Saving the post failed:', error);
    return fail('Could not save the post. Please try again.', 500);
  }
}

/** Deletes a post (not while it's being published). */
export async function removePost(uid: string, postId: string): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const post = await getPost(uid, postId);
  if (!post) return { ok: false, error: 'Post not found.', status: 404 };
  if (post.status === 'publishing') return { ok: false, error: 'This post is being published right now. Try again in a few minutes.', status: 409 };
  const deleted = await deletePost(uid, postId);
  if (deleted === 'locked') return { ok: false, error: 'This post is being published right now. Try again in a few minutes.', status: 409 };
  return deleted ? { ok: true } : { ok: false, error: 'Post not found.', status: 404 };
}
