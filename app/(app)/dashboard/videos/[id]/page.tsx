import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { listLibrary } from '@/lib/media-library';
import { listDriveFiles } from '@/lib/drive/files';
import { getProject } from '@/lib/video/projects';
import { VideoStudio } from '@/components/videos/video-studio';

export const metadata: Metadata = { title: 'Video Studio · Poppit' };

/** Edit a video's scenes, preview them and render it (the render updates its draft). */
export default async function VideoStudioPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');
  const project = await getProject(user.uid, (await params).id);
  if (!project) notFound();
  const [library, drive] = project.campaignId ? await Promise.all([listLibrary(user.uid, project.campaignId).catch(() => []), listDriveFiles(user.uid, project.campaignId).catch(() => [])]) : [[], []];
  return <VideoStudio key={project.id} initial={project} media={[...drive.map(({ url, name, kind }) => ({ url, name, kind })), ...library.map(({ url, name, kind }) => ({ url, name, kind }))]} />;
}
