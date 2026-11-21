import 'server-only';
import { originalVideo } from '@/lib/imagekit/transformations';
import { isVideo, type Post, type PostTarget } from '@/lib/posts/types';
import { GRAPH, appSecretProof } from './oauth';
import { directToken, platformOfDirectId } from './store';

// Publishing a post through each platform's own API (accounts connected directly, without
// any other service). Called by the publish job (lib/inngest/publish-posts.ts) at the post's time.
//
//   YouTube    resumable upload of the post's video (videos.insert)
//   Instagram  media container(s) → wait until processed → media_publish (image, carousel, Reel)
//
// Results never throw: a failure comes back as { status: 'failed', error }.

export type DirectResult = { status: 'published' | 'failed'; externalId: string | null; publicUrl: string | null; error: string | null };

const fail = (error: unknown): DirectResult => ({ status: 'failed', externalId: null, publicUrl: null, error: error instanceof Error ? error.message : String(error) });
const text = (post: Post) => [post.caption.trim(), post.hashtags.join(' ')].filter(Boolean).join('\n\n');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api<T>(res: Response, what: string): Promise<T> {
  const raw = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(raw);
  } catch {}
  const err = body.error as { message?: string; code?: string } | undefined;
  if (!res.ok || (err && err.code && err.code !== 'ok')) throw new Error(`${what}: ${err?.message || raw.slice(0, 200) || res.status}`);
  return body as T;
}

async function download(url: string): Promise<{ bytes: ArrayBuffer; type: string }> {
  // The original file: ImageKit's re-encoding would use (and can run out of) its video allowance.
  const res = await fetch(originalVideo(url), { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Couldn’t download the video (${res.status}).`);
  return { bytes: await res.arrayBuffer(), type: res.headers.get('content-type') || 'video/mp4' };
}

async function youtube(uid: string, post: Post): Promise<DirectResult> {
  const video = post.media.find(isVideo);
  if (!video) return fail('YouTube needs a video.');
  const { token } = await directToken(uid, 'youtube');
  const { bytes, type } = await download(video.url);
  const yt = post.options.youtube;
  const start = await fetch(`https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=${yt.notifySubscribers}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.accessToken}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(bytes.byteLength) },
    body: JSON.stringify({
      snippet: { title: post.title.slice(0, 100) || 'New video', description: text(post).slice(0, 5000), tags: post.hashtags.map((h) => h.replace(/^#/, '')).slice(0, 30), categoryId: '22' },
      status: { privacyStatus: yt.privacyStatus, selfDeclaredMadeForKids: yt.madeForKids },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!start.ok) await api(start, 'YouTube upload start');
  const location = start.headers.get('location');
  if (!location) return fail('YouTube didn’t return an upload address.');
  const done = await api<{ id: string }>(await fetch(location, { method: 'PUT', headers: { 'Content-Type': type, 'Content-Length': String(bytes.byteLength) }, body: bytes, signal: AbortSignal.timeout(600_000) }), 'YouTube upload');
  return { status: 'published', externalId: done.id, publicUrl: `https://www.youtube.com/watch?v=${done.id}`, error: null };
}

const IG = GRAPH; // Instagram API with Facebook Login (Unified login)

async function instagram(uid: string, post: Post): Promise<DirectResult> {
  const { token, externalId } = await directToken(uid, 'instagram');
  const q = (params: Record<string, string>) => new URLSearchParams({ ...params, access_token: token.accessToken, appsecret_proof: appSecretProof(token.accessToken) });
  const create = async (params: Record<string, string>) => (await api<{ id: string }>(await fetch(`${IG}/${externalId}/media?${q(params)}`, { method: 'POST', signal: AbortSignal.timeout(60_000) }), 'Instagram media')).id;
  // Containers process asynchronously (videos can take a minute or two).
  const waitReady = async (id: string) => {
    for (let i = 0; i < 40; i++) {
      const s = await api<{ status_code?: string; status?: string }>(await fetch(`${IG}/${id}?${q({ fields: 'status_code,status' })}`, { signal: AbortSignal.timeout(20_000) }), 'Instagram status');
      if (s.status_code === 'FINISHED') return;
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`Instagram couldn’t process the media (${s.status ?? s.status_code}).`);
      await sleep(5000);
    }
    throw new Error('Instagram took too long to process the media.');
  };
  const caption = text(post).slice(0, 2200);
  let containerId: string;
  if (post.media.length === 1 && isVideo(post.media[0])) {
    containerId = await create({ media_type: 'REELS', video_url: originalVideo(post.media[0].url), caption });
  } else if (post.media.length === 1) {
    containerId = await create({ image_url: post.media[0].url, caption });
  } else {
    const children: string[] = [];
    for (const m of post.media.slice(0, 10)) {
      const id = await create(isVideo(m) ? { media_type: 'VIDEO', video_url: originalVideo(m.url), is_carousel_item: 'true' } : { image_url: m.url, is_carousel_item: 'true' });
      await waitReady(id);
      children.push(id);
    }
    containerId = await create({ media_type: 'CAROUSEL', children: children.join(','), caption });
  }
  await waitReady(containerId);
  const published = await api<{ id: string }>(await fetch(`${IG}/${externalId}/media_publish?${q({ creation_id: containerId })}`, { method: 'POST', signal: AbortSignal.timeout(60_000) }), 'Instagram publish');
  const link = await api<{ permalink?: string }>(await fetch(`${IG}/${published.id}?${q({ fields: 'permalink' })}`, { signal: AbortSignal.timeout(20_000) }), 'Instagram permalink').catch(() => ({ permalink: undefined }));
  return { status: 'published', externalId: published.id, publicUrl: link.permalink ?? null, error: null };
}

/** Publishes the post on one directly connected account. */
export async function publishDirect(uid: string, post: Post, target: PostTarget): Promise<DirectResult> {
  try {
    const p = platformOfDirectId(target.accountId);
    if (p === 'youtube') return await youtube(uid, post);
    if (p === 'instagram') return await instagram(uid, post);
    return fail(`Posting to ${p} directly isn’t supported.`);
  } catch (error) {
    return fail(error);
  }
}

