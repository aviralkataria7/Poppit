import { inngest } from './client';
import { notify } from '@/lib/notifications';
import { failPost } from '@/lib/posts/store';
import { deletePublishedMedia } from '@/lib/posts/cleanup';
import { POST_PUBLISH_EVENT, claimForPublishing, ensurePublishJobs, outcome, publishTarget, recoverStuckPosts, saveDeliveries, type PostPublishData } from '@/lib/posts/publish';
import type { Delivery } from '@/lib/posts/types';

// Publishing scheduled posts to the user's connected YouTube and Instagram accounts.
//
//   publishPost         event post/publish: sleep until the post's time → claim it (once per
//                       version; it can no longer be edited) → publish on each account through the
//                       platform's API → save the result on the post and notify the user
//   queueDuePosts       cron, every 5 min: make sure every post due soon has a job (and resend
//                       the ones whose job never ran, e.g. no worker was running)
//
// Rescheduling bumps the post's publishVersion, so the old job wakes up, finds the post at a newer
// version, and does nothing.

/** Keep each user's posts publishing one or two at a time (uploads are large). */
const USER_CONCURRENCY = 2;

export const publishPost = inngest.createFunction(
  {
    id: 'publish-post',
    name: 'Publish scheduled post',
    retries: 3,
    concurrency: [{ key: 'event.data.uid', limit: USER_CONCURRENCY }],
    onFailure: async ({ event, error }) => {
      const data = event.data.event.data as PostPublishData;
      await failPost(data.postId, data.version, `Publishing failed: ${error.message}`);
      await notify(data.uid, { kind: 'post_failed', title: 'A scheduled post couldn’t be published', body: error.message, href: '/dashboard/posts' });
    },
  },
  { event: POST_PUBLISH_EVENT },
  async ({ event, step }) => {
    const { postId, version, scheduledAt } = event.data as PostPublishData;

    await step.sleepUntil('wait-until-scheduled', new Date(scheduledAt));

    // Only the current version of a still-scheduled post is published, and only once.
    const post = await step.run('claim-post', () => claimForPublishing(postId, version));
    if (!post) return { skipped: 'The post was changed, rescheduled, deleted or already published.' };

    if (!post.targets.length) {
      await step.run('no-accounts', () => saveDeliveries(postId, version, [], { status: 'failed', error: 'The post has no connected accounts to publish to.' }));
      return { status: 'failed' };
    }

    // Each account in its own step, so one platform failing doesn't block (or repeat) the others.
    const deliveries: Delivery[] = [];
    for (const target of post.targets) {
      deliveries.push(await step.run(`publish-${target.platform}-${target.accountId}`, () => publishTarget(post, target)));
    }

    const result = outcome(deliveries);
    await step.run('save-result', () => saveDeliveries(postId, version, deliveries, result));
    await step.run('notify', () =>
      notify(post.ownerId, {
        kind: result.status === 'published' ? 'post_published' : 'post_failed',
        title: result.status === 'published' ? `Published: ${post.title || 'your post'}` : `Couldn’t publish: ${post.title || 'your post'}`,
        body: result.error ?? deliveries.map((d) => `${d.platform} ${d.status}`).join(', '),
        href: '/dashboard/posts',
        campaignId: post.campaignId,
      }),
    );
    // Live everywhere: free the storage its media used (kept if anything still needs it).
    if (result.status === 'published' && !result.error) {
      await step.run('delete-published-media', async () => {
        try {
          return { deleted: await deletePublishedMedia(postId) };
        } catch (error) {
          // Never fail a published post over cleanup.
          console.error(`Cleaning up media for post ${postId} failed:`, error);
          return { deleted: 0 };
        }
      });
    }
    return { status: result.status, deliveries: deliveries.map((d) => `${d.platform}: ${d.status}`) };
  },
);

export const queueDuePosts = inngest.createFunction(
  { id: 'queue-due-posts', name: 'Queue due posts', concurrency: { limit: 1 } },
  { cron: '*/5 * * * *' },
  async ({ step }) => {
    const recovered = await step.run('recover-stuck-posts', () => recoverStuckPosts());
    const sent = await step.run('ensure-publish-jobs', () => ensurePublishJobs());
    return { sent, recovered };
  },
);

export const postFunctions = [publishPost, queueDuePosts];
