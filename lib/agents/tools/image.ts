import 'server-only';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { generateImage } from '@/lib/ai/images';
import { transformImage } from '@/lib/storage/imagekit-transform';
import { AGENT_IMAGE_OPS, fromAgentOp } from '@/lib/imagekit/transformations';
import { ctxOf } from '../context';
import { withUpdates } from '../guidance';
import { reportStep } from '../sandbox-access';
import { saveChatMessage } from '@/lib/agent-chats';
import { agentName } from '@/lib/ai/master-review';
import { MASTER_ID } from '@/lib/orchestration/types';
import type { AgentTaskContext } from '../context';

// Creator Agent image tools:
//   generate_image  makes a post image with Gemini (fallback: OpenAI), stored on ImageKit
//   edit_image      ImageKit AI transformations on an image (background, prompt edits, fill to a
//                   new size, upscale, retouch, text overlay…), saved as a new image
// Every image is added to the run's artifacts, so it reaches the Master Agent with report_result,
// and a small preview is posted in the Master Agent chat right away, so the user sees it was made.

/** Posts a preview of a new image in the Master Agent chat. Never fails the tool. */
async function announceImage(ctx: AgentTaskContext, image: { url: string; name: string }, verb: string) {
  await saveChatMessage(ctx.uid, ctx.campaignId, MASTER_ID, {
    from: 'agent',
    kind: 'artifact',
    planId: ctx.planId,
    text: `${agentName(ctx.agentType)} ${verb} **${image.name}** for "${ctx.task.title}".`,
    attachments: [{ type: 'image', url: image.url, name: image.name }],
  }).catch((error) => console.warn('Posting the image preview failed:', error));
  await reportStep(ctx, `${verb[0].toUpperCase()}${verb.slice(1)} image "${image.name}"`);
}

export const generateImageTool = tool({
  name: 'generate_image',
  description: 'Generate an image for a post (product shot, illustration, background…) with Gemini (or ImageKit). When the task or user asks for an image, create it; don\'t just describe it. Returns a permanent URL to include in save_draft and report_result.',
  parameters: z.object({
    prompt: z.string().describe('A detailed visual description: subject, style, composition, colors, lighting, mood. Avoid text in the image; add text later with edit_image.'),
    format: z.enum(['square', 'portrait', 'story', 'landscape']).describe('square (1:1) feed, portrait (3:4) feed, story (9:16) stories/reels, landscape (16:9) banners/YouTube.'),
    name: z.string().describe('A short file name without extension, e.g. "launch-teaser-1".'),
  }),
  timeoutMs: 180_000,
  execute: async ({ prompt, format, name }, runContext) => {
    const ctx = ctxOf(runContext);
    await reportStep(ctx, `Generating image "${name}"`);
    try {
      const image = await generateImage({ uid: ctx.uid, campaignId: ctx.campaignId, prompt, format, name });
      ctx.generated.push({
        type: 'image',
        name: image.name,
        url: image.url,
        sandboxPath: null,
        mimeType: image.mimeType,
        metadata: { prompt: prompt.slice(0, 500), format, provider: image.provider, ...(image.width ? { width: image.width } : {}), ...(image.height ? { height: image.height } : {}) },
      });
      await announceImage(ctx, image, 'generated');
      return withUpdates(ctx, JSON.stringify({ url: image.url, name: image.name, provider: image.provider }));
    } catch (error) {
      return withUpdates(ctx, `Image generation failed: ${error instanceof Error ? error.message : String(error)}. Try a simpler or safer prompt, or continue without the image.`);
    }
  },
});

export const editImageTool = tool({
  name: 'edit_image',
  description:
    'Apply ImageKit AI transformations to an image (yours or a teammate\'s): remove or change the background, edit with a prompt, extend to a new size (generative fill), resize/crop smartly, upscale, retouch, add a drop shadow, or overlay text. Operations run in order; returns a new permanent URL.',
  parameters: z.object({
    image_url: z.string().describe('The image to transform (an ImageKit URL from generate_image, or any public image URL).'),
    operations: z
      .array(
        z.object({
          type: z.enum(AGENT_IMAGE_OPS),
          prompt: z.string().nullable().describe('change_background/edit: the instruction. generative_fill: optional fill prompt. add_text: the text to overlay.'),
          width: z.number().int().nullable().describe('generative_fill/resize: width in px, e.g. 1080. blur: amount 1–100. rotate: 90/180/270. radius: px (null = round).'),
          height: z.number().int().nullable().describe('generative_fill/resize: height in px, e.g. 1350.'),
          position: z.enum(['top', 'center', 'bottom']).nullable().describe('add_text: where the text goes.'),
        }),
      )
      .min(1)
      .max(5),
    name: z.string().describe('A short file name for the result, without extension.'),
  }),
  timeoutMs: 600_000,
  execute: async ({ image_url, operations, name }, runContext) => {
    const ctx = ctxOf(runContext);
    await reportStep(ctx, `Editing image "${name}"`);
    try {
      const image = await transformImage({ uid: ctx.uid, campaignId: ctx.campaignId, imageUrl: image_url, ops: operations.map(fromAgentOp), name });
      ctx.generated.push({
        type: 'image',
        name: image.name,
        url: image.url,
        sandboxPath: null,
        mimeType: image.name.endsWith('.png') ? 'image/png' : 'image/jpeg',
        metadata: { source: image_url.slice(0, 300), transformation: image.transformation.slice(0, 300), provider: 'imagekit' },
      });
      await announceImage(ctx, image, 'edited');
      return withUpdates(ctx, JSON.stringify({ url: image.url, name: image.name, applied: image.transformation }));
    } catch (error) {
      return withUpdates(ctx, `Image edit failed: ${error instanceof Error ? error.message : String(error)}. Try fewer or different operations, or use the original image.`);
    }
  },
});
