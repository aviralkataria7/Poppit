import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { listProjects } from '@/lib/video/projects';
import { VideosList } from '@/components/videos/videos-list';

export const metadata: Metadata = { title: 'Videos · Poppit' };

/** The campaign's video projects (Video Studio). */
export default async function VideosPage() {
  const user = await requireUser();
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');
  const projects = await listProjects(user.uid, campaign.id);
  return <VideosList key={campaign.id} projects={projects} />;
}
