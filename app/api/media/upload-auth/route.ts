import { getCurrentUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { directUploadAuth, storageFolder } from '@/lib/storage/imagekit';

// POST /api/media/upload-auth — signs one direct browser → ImageKit upload (videos for posts, up
// to ImageKit's limits), into the user's own folder. The private key never leaves the server.

export const runtime = 'nodejs';

export async function POST() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  try {
    const campaign = await getActiveCampaign(user.uid);
    return Response.json({ ...directUploadAuth(), folder: storageFolder(user.uid, campaign?.id ?? null, 'videos') });
  } catch (error) {
    console.error('Signing the upload failed:', error);
    return Response.json({ error: 'Video uploads aren’t set up yet (ImageKit public key missing).' }, { status: 503 });
  }
}
