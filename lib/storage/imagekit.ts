import 'server-only';
import ImageKit, { toFile } from '@imagekit/nodejs';

// Permanent file storage on ImageKit. Agents upload generated images and sandbox files here so
// they outlive the sandbox and can be shown in the app.
//
// Env (server only):
//   IMAGEKIT_PRIVATE_KEY   API private key
//   IMAGEKIT_URL_ENDPOINT  e.g. https://ik.imagekit.io/your_id (needed for AI image generation URLs)

let client: ImageKit | null = null;

function getClient(): ImageKit {
  if (client) return client;
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY;
  if (!privateKey) throw new Error('Missing IMAGEKIT_PRIVATE_KEY: add it to your server environment.');
  client = new ImageKit({ privateKey, timeout: 120_000, maxRetries: 2 });
  return client;
}

export function imagekitUrlEndpoint(): string {
  const endpoint = process.env.IMAGEKIT_URL_ENDPOINT;
  if (!endpoint) throw new Error('Missing IMAGEKIT_URL_ENDPOINT: add it to your server environment.');
  return endpoint.replace(/\/+$/, '');
}

export type StoredFile = { url: string; fileId: string | null; name: string; size: number | null; width: number | null; height: number | null };

/** Folders are per user and campaign, so files never mix between accounts. */
export function storageFolder(uid: string, campaignId: string | null, kind: 'images' | 'files' | 'screens') {
  return `/poppit/${uid}/${campaignId ?? 'no-campaign'}/${kind}`;
}

const safeName = (name: string) => name.replace(/[^\w.-]+/g, '_').slice(0, 120) || 'file';

/**
 * Uploads bytes, or a public URL for ImageKit to fetch, and returns its permanent URL.
 * Names get a unique suffix, so uploads never overwrite each other.
 */
export async function uploadFile(input: {
  data: Uint8Array | string;
  name: string;
  folder: string;
  mimeType?: string;
  tags?: string[];
}): Promise<StoredFile> {
  const name = safeName(input.name);
  const file = typeof input.data === 'string' ? input.data : await toFile(Buffer.from(input.data), name, input.mimeType ? { type: input.mimeType } : undefined);
  const res = await getClient().files.upload({
    file,
    fileName: name,
    folder: input.folder,
    useUniqueFileName: true,
    ...(input.tags?.length ? { tags: input.tags } : {}),
  });
  if (!res.url) throw new Error('ImageKit returned no URL for the upload.');
  return { url: res.url, fileId: res.fileId ?? null, name: res.name ?? name, size: res.size ?? null, width: res.width ?? null, height: res.height ?? null };
}
