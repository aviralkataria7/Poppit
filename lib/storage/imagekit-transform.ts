import 'server-only';
import { planStages, withTransformation, type ImageOp } from '@/lib/imagekit/transformations';
import { imagekitUrlEndpoint, storageFolder, uploadFile, type StoredFile } from './imagekit';

// Applies ImageKit transformations to an image and saves the result as a new permanent file. Used
// by the post editor's Edit Image dialog (/api/media/transform) and by the Creator Agent's
// edit_image tool. The transformation syntax lives in lib/imagekit/transformations (shared with
// the browser for instant previews).
//
// ImageKit allows one AI operation per chain, so each AI operation runs as its own stage:
// transform, wait until ready, save, then the next stage starts from the saved image.

const isImageKitUrl = (url: string) => {
  try {
    return url.startsWith(imagekitUrlEndpoint()) || new URL(url).hostname.endsWith('imagekit.io');
  } catch {
    return false;
  }
};

/**
 * AI transformations run asynchronously on ImageKit's side: until ready, requests get an
 * intermediate response (200 with `is-intermediate-response: true`). Waits for the real image.
 */
async function waitUntilReady(url: string, timeoutMs = 120_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    const res = await fetch(url, { method: 'GET' }).catch(() => null);
    const intermediate = res?.headers.get('is-intermediate-response') === 'true';
    if (res && res.status === 200 && !intermediate && (res.headers.get('content-type') ?? '').startsWith('image/')) {
      await res.body?.cancel().catch(() => {});
      return;
    }
    last = res ? `HTTP ${res.status}${intermediate ? ' (still processing)' : ''}` : 'network error';
    await res?.body?.cancel().catch(() => {});
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`ImageKit did not finish the transformation in time (${last}).`);
}

export type TransformedImage = StoredFile & { transformation: string; sourceUrl: string };

/**
 * Applies the operations (in order) and saves the result as a new file. Images not on ImageKit yet
 * are uploaded first. Returns the new permanent URL and the transformation that was applied.
 */
export async function transformImage(input: {
  uid: string;
  campaignId: string | null;
  imageUrl: string;
  ops: ImageOp[];
  name: string;
}): Promise<TransformedImage> {
  if (input.ops.length === 0) throw new Error('Choose at least one edit.');
  const folder = storageFolder(input.uid, input.campaignId, 'images');
  let current = isImageKitUrl(input.imageUrl) ? input.imageUrl : (await uploadFile({ data: input.imageUrl, name: `${input.name}-source.jpg`, folder })).url;

  const stages = planStages(input.ops);
  const transparent = input.ops.some((o) => o.type === 'remove_background');
  const applied: string[] = [];
  let stored: StoredFile | null = null;
  for (const [i, ops] of stages.entries()) {
    const transformed = withTransformation(current, ops);
    await waitUntilReady(transformed);
    const final = i === stages.length - 1;
    stored = await uploadFile({ data: transformed, name: `${input.name}${final ? '' : `-step${i + 1}`}.${transparent ? 'png' : 'jpg'}`, folder, tags: ['edited', 'imagekit'] });
    applied.push(decodeURIComponent(transformed.split('tr=')[1] ?? ''));
    current = stored.url;
  }
  return { ...stored!, transformation: applied.join(' → '), sourceUrl: input.imageUrl };
}
