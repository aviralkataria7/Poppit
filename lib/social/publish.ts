import 'server-only';
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { originalVideo } from '@/lib/imagekit/transformations';
import { isDriveUrl } from '@/lib/drive/links';
import { downloadDriveFile } from '@/lib/drive/files';
import { isLocalRun, localFile } from '@/lib/local-media';
import { isLocalFileUrl } from '@/lib/local-media-url';
import { uploadTemporaryFile } from '@/lib/storage/firebase';
import { tunnelFile } from './tunnel';
import { isVideo, type Post, type PostTarget } from '@/lib/posts/types';
import { GRAPH, appSecretProof } from './oauth';
import { directToken, platformOfDirectId } from './store';

// Publishing a post through each platform's own API (accounts connected directly, without
// any other service). Called by the publish job (lib/inngest/publish-posts.ts) at the post's time.
//
//   YouTube    resumable upload of the post's video (videos.insert)
//   Instagram  media container(s) → wait until processed → media_publish (image, carousel, Reel)
//
// Instagram downloads a Reel from a link. A video on the user's computer or in Google Drive (see
// lib/local-media.ts) has no such link, so at publishing time Poppit prepares it (audio fixed when
// running locally), puts it on Firebase Storage just long enough for Instagram to fetch it, and
// deletes it straight after. Nothing is stored between scheduling and publishing.
// (Instagram's resumable byte upload rejects uploads for accounts connected through Facebook Login.)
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

const run = promisify(execFile);
/** A file's bytes as fetch accepts them (no copy). */
const bytesOf = async (file: string) => {
  const b = await readFile(file);
  return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
};
const MAX_VIDEO_BYTES = 2_000_000_000;

/**
 * The post's video as a file on this computer, ready to upload: read from the computer, downloaded
 * from Google Drive, or downloaded from storage (the original, not an ImageKit re-encode, which
 * would use its video allowance). `done` removes any temporary copy.
 */
async function prepareVideo(uid: string, url: string): Promise<{ file: string; type: string; size: number; done: () => Promise<void> }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'poppit-publish-'));
  const done = () => rm(dir, { recursive: true, force: true }).catch(() => {});
  try {
    let file: string;
    let type = 'video/mp4';
    if (isLocalFileUrl(url)) {
      const local = await localFile(url);
      if (!local) throw new Error('The video isn’t on this computer any more (it may have been moved or renamed).');
      file = local.path;
      if (/\.mov$/i.test(file)) type = 'video/quicktime';
    } else if (isDriveUrl(url)) {
      file = path.join(dir, 'video');
      type = (await downloadDriveFile(uid, url, file, MAX_VIDEO_BYTES)).mimeType || type;
    } else {
      file = path.join(dir, 'video');
      const res = await fetch(originalVideo(url), { signal: AbortSignal.timeout(30 * 60_000) });
      if (!res.ok || !res.body) throw new Error(`Couldn’t download the video (${res.status}).`);
      type = res.headers.get('content-type') || type;
      await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), createWriteStream(file));
    }
    // When Poppit runs on the user's computer, re-encode just the audio (the picture is copied untouched): some
    // exports have broken audio timing at the start, which Instagram plays as a crackle.
    if (isLocalRun()) {
      const fixed = path.join(dir, 'fixed.mp4');
      const ok = await run('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-i', file, '-map', '0:v', '-map', '0:a?', '-c:v', 'copy', '-af', 'asetpts=N/SR/TB', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', fixed], { timeout: 10 * 60_000 })
        .then(() => true)
        .catch((error) => {
          console.warn('Couldn’t re-encode the video’s audio (posting it as it is):', error instanceof Error ? error.message : error);
          return false;
        });
      if (ok) {
        file = fixed;
        type = 'video/mp4';
      }
    }
    return { file, type, size: (await stat(file)).size, done };
  } catch (error) {
    await done();
    throw error;
  }
}

/**
 * Whether Poppit prepares this Reel itself at publishing time instead of giving Instagram the
 * stored link: videos on this computer or in Google Drive. Stored files keep the link.
 */
const uploadsDirectly = (url: string) => isLocalFileUrl(url) || isDriveUrl(url);

/**
 * A short-lived public link to the prepared video, for Instagram to download: Firebase Storage, or,
 * when Storage refuses the upload (it needs the paid plan) and Poppit runs on the user's computer,
 * a Cloudflare quick tunnel straight to the file. `remove` takes the link down afterwards.
 */
async function temporaryVideoLink(uid: string, postId: string, file: string, type: string): Promise<{ url: string; remove: () => Promise<void> }> {
  // PUBLISH_VIA_TUNNEL=1 skips Firebase Storage altogether (e.g. on the free plan, where it's unavailable).
  if (process.env.PUBLISH_VIA_TUNNEL === '1' && isLocalRun()) return tunnelFile(file, type);
  try {
    return await uploadTemporaryFile(file, `poppit/${uid}/publishing/${postId}-${Date.now()}.mp4`, type);
  } catch (error) {
    if (!isLocalRun()) throw error;
    console.warn('Firebase Storage refused the video, serving it through a Cloudflare tunnel instead:', error instanceof Error ? error.message.replace(/\s+/g, ' ').slice(0, 160) : error);
    return tunnelFile(file, type);
  }
}

async function youtube(uid: string, post: Post): Promise<DirectResult> {
  const video = post.media.find(isVideo);
  if (!video) return fail('YouTube needs a video.');
  const { token } = await directToken(uid, 'youtube');
  const prepared = await prepareVideo(uid, video.url);
  try {
    return await uploadToYoutube(token.accessToken, post, prepared.type, await bytesOf(prepared.file));
  } finally {
    await prepared.done();
  }
}

async function uploadToYoutube(accessToken: string, post: Post, type: string, bytes: Uint8Array<ArrayBuffer>): Promise<DirectResult> {
  const yt = post.options.youtube;
  const start = await fetch(`https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=${yt.notifySubscribers}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(bytes.byteLength) },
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
  let cleanup: (() => Promise<void>) | null = null;
  let retryContainer: (() => Promise<string>) | null = null;
  if (post.media.length === 1 && isVideo(post.media[0]) && uploadsDirectly(post.media[0].url)) {
    // Instagram only takes a link it can download: give it a temporary link to the prepared video, and
    // take the link and the prepared file away as soon as the Reel is out (or has failed). The file
    // stays until then: a tunnel link serves it straight from this computer while Instagram downloads.
    const prepared = await prepareVideo(uid, post.media[0].url);
    let temp: { url: string; remove: () => Promise<void> } | null = null;
    const finish = async () => {
      await temp?.remove();
      await prepared.done();
    };
    try {
      temp = await temporaryVideoLink(uid, post.id, prepared.file, prepared.type);
      containerId = await create({ media_type: 'REELS', video_url: temp.url, caption });
    } catch (error) {
      await finish();
      throw error;
    }
    cleanup = finish;
    // Sometimes Instagram can't download the video through the tunnel (error 2207077, "Media upload
    // has failed"). Nothing was posted then, so it's safe to try once more through a fresh tunnel.
    retryContainer = async () => {
      await temp?.remove();
      temp = null;
      temp = await temporaryVideoLink(uid, post.id, prepared.file, prepared.type);
      return create({ media_type: 'REELS', video_url: temp.url, caption });
    };
  } else if (post.media.length === 1 && isVideo(post.media[0])) {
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
  let published: { id: string };
  try {
    try {
      await waitReady(containerId);
    } catch (error) {
      if (!retryContainer || !(error instanceof Error) || !error.message.startsWith('Instagram couldn’t process')) throw error;
      console.warn(`Instagram couldn't process post ${post.id}, trying once more through a new tunnel:`, error.message);
      containerId = await retryContainer();
      await waitReady(containerId);
    }
    published = await api<{ id: string }>(await fetch(`${IG}/${externalId}/media_publish?${q({ creation_id: containerId })}`, { method: 'POST', signal: AbortSignal.timeout(60_000) }), 'Instagram publish');
  } finally {
    await cleanup?.();
  }
  const link = await api<{ permalink?: string }>(await fetch(`${IG}/${published.id}?${q({ fields: 'permalink' })}`, { signal: AbortSignal.timeout(20_000) }), 'Instagram permalink').catch(() => ({ permalink: undefined }));
  return { status: 'published', externalId: published.id, publicUrl: link.permalink ?? null, error: null };
}

/**
 * The account's Instagram post with this caption published since `since` (ms), if any: used to
 * tell whether a publish that was cut off actually went out, so it isn't posted twice.
 */
export async function findInstagramPost(uid: string, caption: string, since: number): Promise<{ externalId: string; publicUrl: string | null } | null> {
  const { token, externalId } = await directToken(uid, 'instagram');
  const q = new URLSearchParams({ fields: 'id,caption,permalink,timestamp', limit: '15', access_token: token.accessToken, appsecret_proof: appSecretProof(token.accessToken) });
  const res = await api<{ data?: { id: string; caption?: string; permalink?: string; timestamp?: string }[] }>(await fetch(`${IG}/${externalId}/media?${q}`, { signal: AbortSignal.timeout(20_000) }), 'Instagram media list');
  const want = caption.trim().slice(0, 2200).replace(/\s+/g, ' ');
  const hit = (res.data ?? []).find((m) => Date.parse(m.timestamp ?? '') >= since - 5 * 60_000 && (m.caption ?? '').replace(/\s+/g, ' ').trim() === want);
  return hit ? { externalId: hit.id, publicUrl: hit.permalink ?? null } : null;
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

