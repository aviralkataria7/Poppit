import { getCurrentUser } from '@/lib/session';
import { recordMedia } from '@/lib/media-library';
import { getActiveCampaign } from '@/lib/campaigns';
import { storageFolder, uploadFile } from '@/lib/storage/imagekit';

// POST /api/chat/upload (multipart, field "file") — uploads an image (up to 15 MB) or audio file
// (up to 25 MB) attached to a chat message, into the user's own ImageKit folder. Images also go to
// the Media library, so the agents can use them later. (Videos upload straight from the browser,
// through /api/media/upload-auth.)

export const runtime = 'nodejs';
export const maxDuration = 60;

const IMAGES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
const AUDIO = ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg'];

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return Response.json({ error: 'Choose a file.' }, { status: 400 });
  const type = IMAGES.includes(file.type) ? 'image' : AUDIO.includes(file.type) ? 'audio' : null;
  if (!type) return Response.json({ error: 'Attach an image (JPG, PNG, WebP, GIF), an audio file (MP3, WAV, M4A, AAC, OGG) or a video (MP4, MOV, WebM).' }, { status: 400 });
  if (file.size > (type === 'image' ? 15 : 25) * 1024 * 1024) return Response.json({ error: type === 'image' ? 'Images can be up to 15 MB.' : 'Audio files can be up to 25 MB.' }, { status: 400 });
  try {
    const campaign = await getActiveCampaign(user.uid);
    const stored = await uploadFile({
      data: new Uint8Array(await file.arrayBuffer()),
      name: file.name || (type === 'image' ? 'image.jpg' : 'audio.mp3'),
      folder: storageFolder(user.uid, campaign?.id ?? null, type === 'image' ? 'images' : 'files'),
      mimeType: file.type,
      tags: ['chat', 'upload', type],
    });
    if (type === 'image') await recordMedia(user.uid, campaign?.id ?? null, { url: stored.url, fileId: stored.fileId, name: stored.name, source: 'upload', width: stored.width, height: stored.height, kind: 'image' });
    return Response.json({ attachment: { type, url: stored.url, name: stored.name } });
  } catch (error) {
    console.error('Chat upload failed:', error);
    return Response.json({ error: 'The upload failed. Please try again.' }, { status: 502 });
  }
}
