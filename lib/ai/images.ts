import 'server-only';
import { getOpenAIClient } from './openai-client';
import { imagekitUrlEndpoint, storageFolder, uploadFile, type StoredFile } from '@/lib/storage/imagekit';

// Image generation for agents, with two providers:
//   openai    OpenAI's image model (OPENAI_IMAGE_MODEL, default gpt-image-1)
//   imagekit  ImageKit's AI generation (an ik-genimg URL that ImageKit renders on request)
// IMAGE_PROVIDER picks the default (openai); if it fails, the other one is tried. Either way the
// image is uploaded to ImageKit, so the result is a permanent URL.

export type ImageProvider = 'openai' | 'imagekit';
export type ImageSize = 'square' | 'portrait' | 'landscape';

const OPENAI_SIZES: Record<ImageSize, '1024x1024' | '1024x1536' | '1536x1024'> = {
  square: '1024x1024',
  portrait: '1024x1536',
  landscape: '1536x1024',
};
const IMAGEKIT_SIZES: Record<ImageSize, [number, number]> = { square: [1024, 1024], portrait: [1024, 1536], landscape: [1536, 1024] };

export function defaultImageProvider(): ImageProvider {
  return process.env.IMAGE_PROVIDER === 'imagekit' ? 'imagekit' : 'openai';
}

async function withOpenAI(prompt: string, size: ImageSize, name: string, folder: string): Promise<StoredFile> {
  const res = await getOpenAIClient().images.generate({
    model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1',
    prompt,
    size: OPENAI_SIZES[size],
    n: 1,
  });
  const b64 = res.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI returned no image.');
  return uploadFile({ data: Buffer.from(b64, 'base64'), name: `${name}.png`, folder, mimeType: 'image/png', tags: ['generated', 'openai'] });
}

async function withImageKit(prompt: string, size: ImageSize, name: string, folder: string): Promise<StoredFile> {
  const [w, h] = IMAGEKIT_SIZES[size];
  // ImageKit generates the image when this URL is first requested; uploading the URL makes
  // ImageKit fetch it and store the result as a regular file with a permanent URL.
  const source = `${imagekitUrlEndpoint()}/ik-genimg-prompt-${encodeURIComponent(prompt.slice(0, 900))}/${encodeURIComponent(name)}.jpg?tr=w-${w},h-${h}`;
  return uploadFile({ data: source, name: `${name}.jpg`, folder, mimeType: 'image/jpeg', tags: ['generated', 'imagekit'] });
}

/** Generates an image and stores it on ImageKit. Tries the default provider, then the other. */
export async function generateImage(input: {
  uid: string;
  campaignId: string | null;
  prompt: string;
  size: ImageSize;
  name: string;
  provider?: ImageProvider;
}): Promise<StoredFile & { provider: ImageProvider }> {
  const first = input.provider ?? defaultImageProvider();
  const order: ImageProvider[] = first === 'openai' ? ['openai', 'imagekit'] : ['imagekit', 'openai'];
  const folder = storageFolder(input.uid, input.campaignId, 'images');
  let lastError: unknown;
  for (const provider of order) {
    try {
      const stored = provider === 'openai' ? await withOpenAI(input.prompt, input.size, input.name, folder) : await withImageKit(input.prompt, input.size, input.name, folder);
      return { ...stored, provider };
    } catch (error) {
      lastError = error;
      console.warn(`Image generation with ${provider} failed${provider === first ? '; trying the other provider' : ''}:`, error);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Image generation failed.');
}
