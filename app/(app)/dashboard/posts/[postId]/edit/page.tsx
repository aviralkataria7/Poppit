import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { getPost } from '@/lib/posts/store';
import { getPostingAccounts } from '@/lib/integrations/store';
import { isEditable } from '@/lib/posts/types';
import { PostComposer } from '@/components/posts/post-composer';

export const metadata: Metadata = { title: 'Edit post · Poppit' };

/** Edit (and reschedule) a post that hasn't been published yet. */
export default async function EditPostPage({ params }: { params: Promise<{ postId: string }> }) {
  const user = await requireUser();
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');

  const { postId } = await params;
  const [post, connection] = await Promise.all([/^[A-Za-z0-9]{1,64}$/.test(postId) ? getPost(user.uid, postId) : null, getPostingAccounts(user.uid)]);
  if (!post || !isEditable(post)) redirect('/dashboard/posts');

  return (
    <PostComposer
      key={post.id}
      account={campaign.name}
      postId={post.id}
      connection={connection}
      initial={{
        title: post.title,
        caption: post.caption,
        hashtags: post.hashtags,
        platforms: post.platforms,
        media: post.media,
        draftId: post.draftId,
        status: post.status,
        schedule: post.scheduledLocal && post.timeZone ? { ...post.scheduledLocal, timeZone: post.timeZone } : null,
        targets: post.targets,
        options: post.options,
      }}
    />
  );
}
