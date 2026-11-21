import 'server-only';
import ImageKit, { toFile } from '@imagekit/nodejs';

// Permanent file storage on ImageKit. Agents upload generated images and sandbox files here so
// they outlive the sandbox and can be shown in the app.
//
// Env (server only):
//   IMAGEKIT_PRIVATE_KEY   API private key
//   IMAGEKIT_URL_ENDPOINT  e.g. https://ik.imagekit.io/your_id (needed for AI image generation URLs)
//   IMAGEKIT_PUBLIC_KEY    public key, for uploads the browser makes directly (videos)

let client: ImageKit | null = null;

function getClient(): ImageKit {
  if (client) return client;
  // IMAGEKIT_API_KEY is accepted as another name for the private key.
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY || process.env.IMAGEKIT_API_KEY;
  if (!privateKey) throw new Error('Missing IMAGEKIT_PRIVATE_KEY: add it to your server environment.');
  client = new ImageKit({ privateKey, timeout: 120_000, maxRetries: 2 });
  return client;
}

export function imagekitUrlEndpoint(): string {
  const endpoint = process.env.IMAGEKIT_URL_ENDPOINT;
  if (!endpoint) throw new Error('Missing IMAGEKIT_URL_ENDPOINT: add it to your server environment.');
  return endpoint.replace(/\/+$/, '');
}

/**
 * Short-lived, signed parameters that let the browser upload one file straight to ImageKit (used
 * for videos, which are too big to pass through our server). The private key stays here.
 */
export function directUploadAuth(): { token: string; expire: number; signature: string; publicKey: string } {
  const publicKey = process.env.IMAGEKIT_PUBLIC_KEY;
  if (!publicKey) throw new Error('Missing IMAGEKIT_PUBLIC_KEY: add it to your server environment.');
  const expire = Math.floor(Date.now() / 1000) + 10 * 60;
  const auth = getClient().helper.getAuthenticationParameters(undefined, expire);
  return { token: auth.token, expire: Number(auth.expire), signature: auth.signature, publicKey };
}

export type StoredFile = { url: string; fileId: string | null; name: string; size: number | null; width: number | null; height: number | null };

/** Folders are per user and campaign, so files never mix between accounts. */
export function storageFolder(uid: string, campaignId: string | null, kind: 'images' | 'videos' | 'files' | 'screens') {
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

/** The ImageKit file id of a stored file, found from its URL (null if there's no such file). */
export async function findStoredFileId(url: string): Promise<string | null> {
  let path: string;
  try {
    path = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  // "/<imagekit id>/poppit/uid/campaign/videos/name.mp4" → folder "/poppit/uid/campaign/videos", name "name.mp4"
  const filePath = path.replace(/^\/[^/]+(?=\/poppit\/)/, '');
  const slash = filePath.lastIndexOf('/');
  const folder = filePath.slice(0, slash) || '/';
  const name = filePath.slice(slash + 1);
  if (!name || !filePath.startsWith('/poppit/')) return null;
  const found = (await getClient().assets.list({ path: folder, searchQuery: `name = "${name.replace(/"/g, '')}"`, limit: 5 })) as unknown as { fileId?: string; filePath?: string; type?: string }[];
  return found.find((f) => f.type !== 'folder' && f.filePath === filePath)?.fileId ?? null;
}

/**
 * Deletes a stored file from ImageKit, by its id or (when the id wasn't kept) by finding it from its
 * URL. Returns whether a file was deleted; a file that's already gone counts as not deleted.
 */
export async function deleteStoredFile(input: { url: string; fileId?: string | null }): Promise<boolean> {
  const fileId = input.fileId ?? (await findStoredFileId(input.url));
  if (!fileId) return false;
  try {
    await getClient().files.delete(fileId);
    return true;
  } catch (error) {
    if ((error as { status?: number })?.status === 404) return false;
    throw error;
  }
}
