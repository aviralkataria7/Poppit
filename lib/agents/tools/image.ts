import 'server-only';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { defaultImageProvider, generateImage } from '@/lib/ai/images';
import { ctxOf } from '../context';
import { reportStep } from '../sandbox-access';

// generate_image (Creator Agent): makes an image with the default provider (IMAGE_PROVIDER), falling
// back to the other one, and stores it on ImageKit. The image is added to the run's artifacts.

export const generateImageTool = tool({
  name: 'generate_image',
  description: 'Generate an image for a post (product shot, illustration, background…). Returns a permanent URL to include in report_result.',
  parameters: z.object({
    prompt: z.string().describe('A detailed visual description: subject, style, composition, colors, mood. No text in the image unless essential.'),
    size: z.enum(['square', 'portrait', 'landscape']).describe('square for feed posts, portrait for stories/reels, landscape for banners.'),
    name: z.string().describe('A short file name without extension, e.g. "launch-teaser-1".'),
  }),
  execute: async ({ prompt, size, name }, runContext) => {
    const ctx = ctxOf(runContext);
    await reportStep(ctx, `Generating image "${name}"`);
    try {
      const image = await generateImage({ uid: ctx.uid, campaignId: ctx.campaignId, prompt, size, name, provider: defaultImageProvider() });
      ctx.generated.push({
        type: 'image',
        name: image.name,
        url: image.url,
        sandboxPath: null,
        mimeType: image.name.endsWith('.png') ? 'image/png' : 'image/jpeg',
        metadata: { prompt: prompt.slice(0, 500), size, provider: image.provider, ...(image.width ? { width: image.width } : {}), ...(image.height ? { height: image.height } : {}) },
      });
      return JSON.stringify({ url: image.url, name: image.name, provider: image.provider });
    } catch (error) {
      return `Image generation failed: ${error instanceof Error ? error.message : String(error)}. Try a simpler prompt, or continue without the image.`;
    }
  },
});
