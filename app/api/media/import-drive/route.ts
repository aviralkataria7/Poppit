import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { queueDriveImports } from '@/lib/drive/import';

// POST /api/media/import-drive { fileIds } — copies Google Drive files (already picked or linked
// through "From Google Drive") into the campaign's Media library, in the background, so they can
// be scheduled like uploads. Each file appears in the library when its copy is done.

export const runtime = 'nodejs';

const schema = z.object({ fileIds: z.array(z.string().regex(/^[\w-]{10,200}$/)).min(1).max(200) });

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Choose up to 200 Google Drive files.' }, { status: 400 });
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) return Response.json({ error: 'Pick a campaign first.' }, { status: 400 });
  try {
    const queued = await queueDriveImports(user.uid, campaign.id, parsed.data.fileIds);
    return Response.json({ queued });
  } catch (error) {
    console.error('Queuing Drive imports failed:', error);
    return Response.json({ error: 'Couldn’t start the import. Please try again.' }, { status: 502 });
  }
}
