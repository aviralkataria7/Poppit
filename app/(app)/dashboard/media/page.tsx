import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { listLibrary } from '@/lib/media-library';
import { MediaLibrary } from '@/components/media/media-library';

export const metadata: Metadata = { title: 'Media · Poppit' };

/** Every image and video in the open campaign. */
export default async function MediaPage() {
  const user = await requireUser();
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');
  const items = await listLibrary(user.uid, campaign.id);
  return <MediaLibrary key={campaign.id} items={items} />;
}
