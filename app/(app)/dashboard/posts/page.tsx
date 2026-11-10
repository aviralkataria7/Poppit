import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { listCampaignAiDrafts, listCampaignPosts } from '@/lib/posts/store';
import { PostsView } from '@/components/posts/posts-view';

export const metadata: Metadata = { title: 'Posts · Poppit' };

export default async function PostsPage() {
  const user = await requireUser();
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');

  const [posts, drafts] = await Promise.all([listCampaignPosts(user.uid, campaign.id), listCampaignAiDrafts(user.uid, campaign.id)]);
  return <PostsView key={campaign.id} posts={posts} drafts={drafts} />;
}
