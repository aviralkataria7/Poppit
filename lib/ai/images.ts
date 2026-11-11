import 'server-only';
import { GoogleGenAI } from '@google/genai';
import { getOpenAIClient } from './openai-client';
import { imagekitUrlEndpoint, storageFolder, uploadFile, type StoredFile } from '@/lib/storage/imagekit';

// Image generation for post visuals, tried in order until one works:
//   gemini    Google's Gemini image model (GEMINI_IMAGE_MODEL, default gemini-2.5-flash-image)
//   imagekit  ImageKit's AI generation (ik-genimg), when IMAGEKIT_URL_ENDPOINT is set up
//   openai    OpenAI's image model (OPENAI_IMAGE_MODEL, default gpt-image-2), as a last resort
// IMAGE_PROVIDER moves one provider to the front. Every image is stored on ImageKit (permanent
// URL), where AI transformations can then be applied (lib/storage/imagekit-transform).
//
// Env (server only): GEMINI_API_KEY (or GOOGLE_API_KEY), IMAGEKIT_PRIVATE_KEY, IMAGEKIT_URL_ENDPOINT,
// OPENAI_API_KEY.

export type ImageProvider = 'gemini' | 'imagekit' | 'openai';
export type ImageFormat = 'square' | 'portrait' | 'story' | 'landscape';

const GEMINI_RATIOS: Record<ImageFormat, string> = { square: '1:1', portrait: '3:4', story: '9:16', landscape: '16:9' };
const OPENAI_SIZES: Record<ImageFormat, '1024x1024' | '1024x1536' | '1536x1024'> = {
  square: '1024x1024',
  portrait: '1024x1536',
  story: '1024x1536',
  landscape: '1536x1024',
};

const IMAGEKIT_SIZES: Record<ImageFormat, [number, number]> = { square: [1080, 1080], portrait: [1080, 1440], story: [1080, 1920], landscape: [1920, 1080] };

export function defaultImageProvider(): ImageProvider {
  const p = process.env.IMAGE_PROVIDER;
  return p === 'openai' || p === 'imagekit' ? p : 'gemini';
}

/** Providers to try, configured ones only, with the default first. */
function providerOrder(): ImageProvider[] {
  const configured: ImageProvider[] = [];
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) configured.push('gemini');
  if (process.env.IMAGEKIT_URL_ENDPOINT && (process.env.IMAGEKIT_PRIVATE_KEY || process.env.IMAGEKIT_API_KEY)) configured.push('imagekit');
  if (process.env.OPENAI_API_KEY) configured.push('openai');
  const first = defaultImageProvider();
  return configured.includes(first) ? [first, ...configured.filter((p) => p !== first)] : configured;
}

let gemini: GoogleGenAI | null = null;
function getGemini(): GoogleGenAI {
  if (gemini) return gemini;
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY: add it to your server environment.');
  gemini = new GoogleGenAI({ apiKey });
  return gemini;
}

type Generated = { data: Buffer; mimeType: string };

async function withGemini(prompt: string, format: ImageFormat): Promise<Generated> {
  const res = await getGemini().models.generateContent({
    model: process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image',
    contents: prompt,
    config: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: GEMINI_RATIOS[format] } },
  });
  for (const part of res.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data) return { data: Buffer.from(part.inlineData.data, 'base64'), mimeType: part.inlineData.mimeType || 'image/png' };
  }
  const reason = res.candidates?.[0]?.finishReason ?? res.promptFeedback?.blockReason ?? 'no image in the response';
  throw new Error(`Gemini returned no image (${reason}).`);
}

async function withOpenAI(prompt: string, format: ImageFormat): Promise<Generated> {
  const res = await getOpenAIClient().images.generate({
    model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2',
    prompt,
    size: OPENAI_SIZES[format],
    n: 1,
  });
  const b64 = res.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI returned no image.');
  return { data: Buffer.from(b64, 'base64'), mimeType: 'image/png' };
}

/** ImageKit renders the image when its URL is requested; storing that URL saves it as a regular file. */
function imagekitSource(prompt: string, format: ImageFormat, name: string): string {
  const [w, h] = IMAGEKIT_SIZES[format];
  return `${imagekitUrlEndpoint()}/ik-genimg-prompt-${encodeURIComponent(prompt.slice(0, 900))}/${encodeURIComponent(name)}.jpg?tr=w-${w},h-${h}`;
}

/** Generates an image and stores it on ImageKit, trying each configured provider in order. */
export async function generateImage(input: {
  uid: string;
  campaignId: string | null;
  prompt: string;
  format: ImageFormat;
  name: string;
}): Promise<StoredFile & { provider: ImageProvider; mimeType: string }> {
  // Images are kept on ImageKit; without it there is nowhere to store them, so don't generate.
  if (!process.env.IMAGEKIT_PRIVATE_KEY && !process.env.IMAGEKIT_API_KEY) {
    throw new Error("Image storage (ImageKit) isn't set up yet, so images can't be created right now. Don't retry; continue without the image and say so.");
  }
  const order = providerOrder();
  if (order.length === 0) throw new Error('No image provider is set up: add GEMINI_API_KEY (or ImageKit / OpenAI keys).');
  const folder = storageFolder(input.uid, input.campaignId, 'images');
  let lastError: unknown;
  for (const provider of order) {
    try {
      if (provider === 'imagekit') {
        const stored = await uploadFile({ data: imagekitSource(input.prompt, input.format, input.name), name: `${input.name}.jpg`, folder, mimeType: 'image/jpeg', tags: ['generated', 'imagekit'] });
        return { ...stored, provider, mimeType: 'image/jpeg' };
      }
      const image = provider === 'gemini' ? await withGemini(input.prompt, input.format) : await withOpenAI(input.prompt, input.format);
      const ext = image.mimeType.includes('jpeg') ? 'jpg' : image.mimeType.split('/')[1] || 'png';
      const stored = await uploadFile({
        data: image.data,
        name: `${input.name}.${ext}`,
        folder,
        mimeType: image.mimeType,
        tags: ['generated', provider],
      });
      return { ...stored, provider, mimeType: image.mimeType };
    } catch (error) {
      lastError = error;
      console.warn(`Image generation with ${provider} failed; trying the next provider if there is one: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Image generation failed.');
}
