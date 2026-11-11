import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { listCampaignPosts } from '@/lib/posts/store';
import { CalendarView } from '@/components/calendar/calendar-view';

export const metadata: Metadata = { title: 'Calendar · Poppit' };

/** The active campaign's posts that have a time (scheduled, publishing, published or failed). */
export default async function CalendarPage() {
  const user = await requireUser();
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');

  const all = await listCampaignPosts(user.uid, campaign.id);
  const posts = all.filter((p) => p.scheduledAt !== null);
  return <CalendarView key={campaign.id} posts={posts} unscheduled={all.length - posts.length} campaignName={campaign.name} />;
}
