import { getCurrentUser } from '@/lib/session';
import { recordMedia } from '@/lib/media-library';
import { getActiveCampaign } from '@/lib/campaigns';
import { storageFolder, uploadFile } from '@/lib/storage/imagekit';
import type { PostMedia } from '@/lib/posts/types';

// POST /api/media/upload (multipart, field "file") — uploads an image for a post to ImageKit and
// returns it as post media (permanent URL). Images only, up to 15 MB.

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_BYTES = 15 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return Response.json({ error: 'Choose an image to upload.' }, { status: 400 });
  if (!TYPES.includes(file.type)) return Response.json({ error: 'Use a JPG, PNG, WebP, GIF or AVIF image.' }, { status: 400 });
  if (file.size > MAX_BYTES) return Response.json({ error: 'Images can be up to 15 MB.' }, { status: 400 });

  try {
    const campaign = await getActiveCampaign(user.uid);
    const stored = await uploadFile({
      data: new Uint8Array(await file.arrayBuffer()),
      name: file.name || 'upload.jpg',
      folder: storageFolder(user.uid, campaign?.id ?? null, 'images'),
      mimeType: file.type,
      tags: ['post', 'upload'],
    });
    const media: PostMedia = { url: stored.url, fileId: stored.fileId, name: stored.name, kind: 'image', width: stored.width, height: stored.height, source: 'upload', originalUrl: null, transformation: null };
    await recordMedia(user.uid, campaign?.id ?? null, media);
    return Response.json({ media });
  } catch (error) {
    console.error('Upload failed:', error);
    return Response.json({ error: error instanceof Error && /IMAGEKIT/.test(error.message) ? 'Image storage (ImageKit) isn’t set up yet.' : 'The upload failed. Please try again.' }, { status: 502 });
  }
}
