import { z } from 'zod';
import { recordMedia } from '@/lib/media-library';
import { getCurrentUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { imageOpSchema } from '@/lib/imagekit/op-schema';
import { transformImage } from '@/lib/storage/imagekit-transform';
import type { PostMedia } from '@/lib/posts/types';

// POST /api/media/transform { imageUrl, ops, name? } — applies ImageKit transformations (AI or
// instant) and saves the result as a new image with its own permanent URL. Used by the Edit Image
// dialog; the Creator Agent's edit_image tool runs the same code.

export const runtime = 'nodejs';
export const maxDuration = 300;

const bodySchema = z.object({
  imageUrl: z.string().url(),
  ops: z.array(imageOpSchema).min(1).max(12),
  name: z.string().max(80).optional(),
});

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Those edits aren’t valid.' }, { status: 400 });

  try {
    const campaign = await getActiveCampaign(user.uid);
    const image = await transformImage({
      uid: user.uid,
      campaignId: campaign?.id ?? null,
      imageUrl: parsed.data.imageUrl,
      ops: parsed.data.ops,
      name: (parsed.data.name ?? `edited-${Date.now()}`).replace(/\.[a-z]+$/i, ''),
    });
    const media: PostMedia = {
      url: image.url,
      fileId: image.fileId,
      name: image.name,
      width: image.width,
      height: image.height,
      source: 'edited',
      originalUrl: image.sourceUrl,
      transformation: image.transformation,
    };
    await recordMedia(user.uid, campaign?.id ?? null, media);
    return Response.json({ media });
  } catch (error) {
    console.error('Image edit failed:', error);
    return Response.json({ error: error instanceof Error ? error.message : 'The edit failed.' }, { status: 502 });
  }
}
