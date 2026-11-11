import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { recordMedia } from '@/lib/media-library';

// POST /api/media/library { media } — records a file the browser uploaded straight to ImageKit
// (videos), so it appears in the media library. Only ImageKit URLs are accepted.

export const runtime = 'nodejs';

const schema = z.object({
  media: z.object({
    url: z.string().url().refine((u) => new URL(u).hostname.endsWith('imagekit.io'), 'ImageKit URLs only'),
    fileId: z.string().max(200).nullable(),
    name: z.string().max(200),
    kind: z.enum(['image', 'video']),
    width: z.number().nullable(),
    height: z.number().nullable(),
  }),
});

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid media.' }, { status: 400 });
  const campaign = await getActiveCampaign(user.uid);
  await recordMedia(user.uid, campaign?.id ?? null, { ...parsed.data.media, source: 'upload' });
  return Response.json({ ok: true });
}
