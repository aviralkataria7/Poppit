import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { listLibrary } from '@/lib/media-library';
import { listDriveFiles } from '@/lib/drive/files';
import { VideoBriefForm } from '@/components/videos/brief-form';

export const metadata: Metadata = { title: 'New video · Poppit' };

/** Write a brief; the Video Editor turns it into a storyboard to edit in the studio. */
export default async function NewVideoPage({ searchParams }: { searchParams: Promise<{ media?: string | string[] }> }) {
  const user = await requireUser();
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');
  const { media } = await searchParams;
  const [library, drive] = await Promise.all([listLibrary(user.uid, campaign.id).catch(() => []), listDriveFiles(user.uid, campaign.id).catch(() => [])]);
  const preselected = ([] as string[]).concat(media ?? []).filter((u) => /^https:\/\//.test(u)).slice(0, 8);
  return <VideoBriefForm media={[...drive.filter((f) => f.kind !== 'audio').map(({ url, name, kind }) => ({ url, name, kind })), ...library.map(({ url, name, kind }) => ({ url, name, kind }))]} preselected={preselected} />;
}
