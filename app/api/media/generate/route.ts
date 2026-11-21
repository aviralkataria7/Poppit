import { z } from 'zod';
import { recordMedia } from '@/lib/media-library';
import { getCurrentUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { generateImage, ImageGenerationError } from '@/lib/ai/images';
import { AiKeysMissingError } from '@/lib/integrations/ai-keys';
import type { PostMedia } from '@/lib/posts/types';

// POST /api/media/generate { prompt, format } — generates a post image (Gemini, then ImageKit AI,
// then OpenAI, whichever is set up) and stores it on ImageKit. The same generator the Creator
// Agent's generate_image tool uses.

export const runtime = 'nodejs';
export const maxDuration = 180;

const bodySchema = z.object({
  prompt: z.string().trim().min(3).max(1500),
  format: z.enum(['square', 'portrait', 'story', 'landscape']),
});

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Describe the image you want (at least a few words).' }, { status: 400 });

  try {
    const campaign = await getActiveCampaign(user.uid);
    const image = await generateImage({
      uid: user.uid,
      campaignId: campaign?.id ?? null,
      prompt: parsed.data.prompt,
      format: parsed.data.format,
      name: `post-${Date.now()}`,
    });
    const media: PostMedia = { url: image.url, fileId: image.fileId, name: image.name, width: image.width, height: image.height, source: 'generated', originalUrl: null, transformation: null };
    await recordMedia(user.uid, campaign?.id ?? null, media);
    return Response.json({ media, provider: image.provider });
  } catch (error) {
    if (error instanceof AiKeysMissingError) return Response.json({ error: error.message, needsKeys: true }, { status: 409 });
    if (error instanceof ImageGenerationError) return Response.json({ error: error.message }, { status: 502 });
    console.error('Image generation failed:', error);
    // The library's messages are written for the AI agents; show people a plain one.
    const text = error instanceof Error ? error.message : '';
    const message = /isn.t set up|IMAGEKIT|GEMINI|Missing/i.test(text)
      ? 'Image generation isn’t set up yet. Please try again later.'
      : 'Image generation failed. Please try again in a moment.';
    return Response.json({ error: message }, { status: 502 });
  }
}
