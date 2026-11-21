import 'server-only';
import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import { openaiClientFor } from './openai-client';
import { AiKeysMissingError, isAppKeyOwner, missingMessage, recordCapability, resolveAiKeys, type AiKeys } from '@/lib/integrations/ai-keys';
import { imagekitUrlEndpoint, storageFolder, uploadFile, type StoredFile } from '@/lib/storage/imagekit';

// Image generation for post visuals, tried in order until one works:
//   gemini    Google's Gemini image model (GEMINI_IMAGE_MODEL, default gemini-3.1-flash-image)
//   openai    OpenAI's image model (OPENAI_IMAGE_MODEL, default gpt-image-2)
//   imagekit  ImageKit's AI generation (ik-genimg): the app owner only, since it bills the app
// Gemini and OpenAI always run on the user's own keys (Settings → Integrations; the server's keys
// only for the app owner, lib/integrations/ai-keys).
// IMAGE_PROVIDER moves one provider to the front. Every image is stored on ImageKit (permanent
// URL), where AI transformations can then be applied (lib/storage/imagekit-transform).
//
// Env (server only): IMAGEKIT_PRIVATE_KEY, IMAGEKIT_URL_ENDPOINT (storage), GEMINI_IMAGE_MODEL,
// OPENAI_IMAGE_MODEL.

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

/** Every image is saved at exactly the picked format, at these sizes (what the platforms expect). */
const OUTPUT_SIZES = IMAGEKIT_SIZES;
const FORMAT_LABELS: Record<ImageFormat, string> = { square: 'square 1:1', portrait: 'portrait 3:4', story: 'vertical 9:16', landscape: 'wide 16:9' };

/**
 * Not every model can make every shape (OpenAI only makes 1:1, 2:3 and 3:2), so the prompt says the
 * final shape and asks for a safe margin; the image is then cropped from the centre to that shape.
 */
const withComposition = (prompt: string, format: ImageFormat) =>
  `${prompt}\n\nComposition: the final image is ${FORMAT_LABELS[format]}. Keep all text, logos and key subjects well inside the centre with generous margins; nothing important near any edge, because the edges may be trimmed.`;

/** Crops (from the centre) and resizes to exactly the picked format, as a JPEG. */
async function fitToFormat(image: Generated, format: ImageFormat): Promise<Generated & { width: number; height: number }> {
  const [width, height] = OUTPUT_SIZES[format];
  const data = await sharp(image.data).rotate().resize(width, height, { fit: 'cover', position: 'centre' }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
  return { data, mimeType: 'image/jpeg', width, height };
}

export function defaultImageProvider(): ImageProvider {
  const p = process.env.IMAGE_PROVIDER;
  return p === 'openai' || p === 'imagekit' ? p : 'gemini';
}

/** Providers to try, configured ones only, with the default first. */
function providerOrder(keys: AiKeys, owner: boolean): ImageProvider[] {
  const configured: ImageProvider[] = [];
  if (keys.gemini) configured.push('gemini');
  if (keys.openai) configured.push('openai');
  // Last resort, and only for the app owner (it bills the app's ImageKit account).
  if (owner && process.env.IMAGEKIT_URL_ENDPOINT && (process.env.IMAGEKIT_PRIVATE_KEY || process.env.IMAGEKIT_API_KEY)) configured.push('imagekit');
  const first = defaultImageProvider();
  return configured.includes(first) ? [first, ...configured.filter((p) => p !== first)] : configured;
}

const geminiClients = new Map<string, GoogleGenAI>();
function getGemini(apiKey: string): GoogleGenAI {
  let client = geminiClients.get(apiKey);
  if (!client) {
    client = new GoogleGenAI({ apiKey });
    if (geminiClients.size > 200) geminiClients.clear();
    geminiClients.set(apiKey, client);
  }
  return client;
}

type Generated = { data: Buffer; mimeType: string };

async function withGemini(apiKey: string, prompt: string, format: ImageFormat): Promise<Generated> {
  const res = await getGemini(apiKey).models.generateContent({
    model: process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image',
    contents: prompt,
    config: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: GEMINI_RATIOS[format] } },
  });
  for (const part of res.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data) return { data: Buffer.from(part.inlineData.data, 'base64'), mimeType: part.inlineData.mimeType || 'image/png' };
  }
  const reason = res.candidates?.[0]?.finishReason ?? res.promptFeedback?.blockReason ?? 'no image in the response';
  throw new Error(`Gemini returned no image (${reason}).`);
}

async function withOpenAI(apiKey: string, prompt: string, format: ImageFormat, quality?: 'low'): Promise<Generated> {
  const res = await openaiClientFor(apiKey).images.generate({
    ...(quality ? { quality } : {}),
    model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2',
    prompt,
    size: OPENAI_SIZES[format],
    n: 1,
  });
  const b64 = res.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI returned no image.');
  return { data: Buffer.from(b64, 'base64'), mimeType: 'image/png' };
}

const MIN_IMAGE_BYTES = 2_000;

/** Image generation failed with every provider; the message says why, in plain words. */
export class ImageGenerationError extends Error {}

/** One provider's failure, explained for the user. */
/**
 * A provider's image failure, explained for the user. `plan` = the key's plan or account doesn't
 * allow images (lasting, shown on the key in Settings → Integrations), not a passing hiccup.
 */
export function explainImageFailure(provider: ImageProvider, error: unknown): { text: string; plan: boolean } {
  const text = error instanceof Error ? error.message : String(error);
  if (provider === 'gemini' && /limit: 0|free_tier/i.test(text)) {
    return { plan: true, text: 'Not in your plan: Google’s free tier has no image allowance (Gemini Plus doesn’t cover API keys). Turn on billing for the key’s project in Google AI Studio.' };
  }
  if (provider === 'gemini' && /quota|RESOURCE_EXHAUSTED|429/i.test(text)) return { plan: false, text: 'Gemini’s image limit for now is used up. Try again later.' };
  if (provider === 'openai' && /insufficient_quota|billing|exceeded your current quota/i.test(text)) return { plan: true, text: 'No credit for images: add credit under Billing on platform.openai.com.' };
  if (provider === 'openai' && /verif|organization must be verified/i.test(text)) return { plan: true, text: 'OpenAI needs your organization verified before it makes images (platform.openai.com → Settings → Organization).' };
  if (provider === 'openai' && /429/i.test(text)) return { plan: false, text: 'OpenAI is rate-limiting this key. Try again in a minute.' };
  return { plan: false, text: `${provider === 'gemini' ? 'Gemini' : provider === 'openai' ? 'OpenAI' : 'ImageKit'} couldn’t make the image (${text.slice(0, 160)}).` };
}

const explain = (provider: ImageProvider, error: unknown) => explainImageFailure(provider, error).text;

/** Tries to make one small test image with a key (for Settings → Integrations → Check). */
export async function probeImage(provider: 'gemini' | 'openai', apiKey: string): Promise<void> {
  const image = provider === 'gemini' ? await withGemini(apiKey, 'A small flat blue circle on a white background.', 'square') : await withOpenAI(apiKey, 'A small flat blue circle on a white background.', 'square', 'low');
  if (image.data.length < MIN_IMAGE_BYTES) throw new Error('No usable image came back.');
}

/** ImageKit renders the image when its URL is requested: fetch it and check it's really an image. */
async function withImagekit(url: string): Promise<Generated> {
  const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.startsWith('image/')) throw new Error(`ImageKit returned ${res.status} ${type || 'no content type'}`);
  return { data: Buffer.from(await res.arrayBuffer()), mimeType: type.split(';')[0] };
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
  const [keys, owner] = await Promise.all([resolveAiKeys(input.uid), isAppKeyOwner(input.uid)]);
  const missing = (['gemini', 'openai'] as const).filter((p) => !keys[p]);
  if (missing.length) throw new AiKeysMissingError(missingMessage([...missing]));
  const order = providerOrder(keys, owner);
  const folder = storageFolder(input.uid, input.campaignId, 'images');
  let lastError: unknown;
  const problems: string[] = [];
  for (const provider of order) {
    try {
      const prompt = withComposition(input.prompt, input.format);
      const raw =
        provider === 'imagekit'
          ? await withImagekit(imagekitSource(prompt, input.format, input.name))
          : provider === 'gemini'
            ? await withGemini(keys.gemini!, prompt, input.format)
            : await withOpenAI(keys.openai!, prompt, input.format);
      // A real picture is many kilobytes; anything tiny is an error placeholder, not an image.
      if (raw.data.length < MIN_IMAGE_BYTES) throw new Error(`${provider} returned no usable image (${raw.data.length} bytes).`);
      const image = await fitToFormat(raw, input.format);
      const ext = image.mimeType.includes('jpeg') ? 'jpg' : image.mimeType.split('/')[1] || 'png';
      const stored = await uploadFile({
        data: image.data,
        name: `${input.name}.${ext}`,
        folder,
        mimeType: image.mimeType,
        tags: ['generated', provider],
      });
      if (provider !== 'imagekit') void recordCapability(input.uid, provider, 'images', true);
      return { ...stored, width: stored.width ?? image.width, height: stored.height ?? image.height, provider, mimeType: image.mimeType };
    } catch (error) {
      lastError = error;
      const why = explainImageFailure(provider, error);
      problems.push(why.text);
      // A plan limit is lasting: show it on the key in Settings → Integrations.
      if (why.plan && provider !== 'imagekit') void recordCapability(input.uid, provider, 'images', false, why.text);
      console.warn(`Image generation with ${provider} failed; trying the next provider if there is one: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new ImageGenerationError(problems.join(' ') || (lastError instanceof Error ? lastError.message : 'Image generation failed.'));
}
