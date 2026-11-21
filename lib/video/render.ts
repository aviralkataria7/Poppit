import 'server-only';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { safeFetch } from '@/lib/net/safe-fetch';
import { storageFolder, uploadFile } from '@/lib/storage/imagekit';
import { brandColors, type Brand } from '@/lib/brand';
import { isDriveUrl } from '@/lib/drive/links';
import { originalVideo } from '@/lib/imagekit/transformations';
import { DRIVE_LIMITS, DriveFileError, downloadDriveFile } from '@/lib/drive/files';
import { composeVideo } from './compose';
import { MUSIC_TRACKS, type MusicKey, type Storyboard } from './storyboard';

// Renders a storyboard to an MP4 with Hyperframes (Apache-2.0), in a private temporary folder:
//
//   1. download the images (public https only, via safeFetch, or the user's Google Drive files) and
//      the brand logo, as local files; clips are cut to just the seconds each scene plays
//   2. write the project (./compose.ts) with a local GSAP and the music track
//   3. `hyperframes check` (must pass), then `hyperframes render`
//   4. a thumbnail with ffmpeg, then both uploaded to ImageKit
//
// Hyperframes runs with telemetry off and a minimal environment (none of Poppit's secrets), in the
// temporary folder (it never sees Poppit's .env). One render at a time per server process.

const run = promisify(execFile);
const root = () => process.cwd();
const hfBin = () => path.join(/* turbopackIgnore: true */ root(), 'node_modules', '.bin', 'hyperframes');
const gsapFile = () => path.join(/* turbopackIgnore: true */ root(), 'node_modules', 'gsap', 'dist', 'gsap.min.js');
const musicDir = () => path.join(/* turbopackIgnore: true */ root(), 'video-assets', 'music');

const RENDER_TIMEOUT_MS = 5 * 60_000;

/** A problem with the storyboard or its assets, worded for the agent (it can fix and retry). */
export class VideoInputError extends Error {}

export type RenderedVideo = { url: string; fileId: string | null; name: string; posterUrl: string | null; duration: number; width: number; height: number };

// One render at a time in this process (each render already uses every CPU core).
let queue: Promise<unknown> = Promise.resolve();
const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
};

/** Hyperframes with telemetry off and no secrets in its environment. */
function hfEnv() {
  const keep = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'USER', 'SHELL'];
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', HYPERFRAMES_NO_TELEMETRY: '1', DO_NOT_TRACK: '1', CI: '1' };
  for (const k of keep) if (process.env[k]) env[k] = process.env[k]!;
  return env;
}

/** A Drive file (the user's, streamed to a temp file), as a VideoInputError when it can't be read. */
async function fromDrive(uid: string, url: string, out: string, maxBytes: number) {
  try {
    await downloadDriveFile(uid, url, out, maxBytes);
  } catch (error) {
    throw new VideoInputError(error instanceof DriveFileError ? error.message : `Couldn't read a Google Drive file: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}

async function downloadImage(uid: string, url: string, out: string, max: number): Promise<{ width: number; height: number }> {
  let source: Buffer | string;
  if (isDriveUrl(url)) {
    source = `${out}.src`;
    await fromDrive(uid, url, source, DRIVE_LIMITS.image);
  } else {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new VideoInputError(`Not a valid image URL: ${url.slice(0, 80)}`);
    }
    const res = await safeFetch(u, { maxBytes: 20_000_000, timeoutMs: 30_000, accept: 'image/*' }).catch((e: Error) => {
      throw new VideoInputError(`Couldn't download the image ${url.slice(0, 80)}: ${e.message}`);
    });
    source = res.body;
  }
  try {
    const info = await sharp(source, { density: 200 }).rotate().resize(max, max, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toFile(out);
    return { width: info.width, height: info.height };
  } catch {
    throw new VideoInputError(`The file at ${url.slice(0, 80)} isn't an image Poppit can use.`);
  } finally {
    if (typeof source === 'string') await rm(source, { force: true }).catch(() => {});
  }
}

/** Downloads the user's video or audio (public https, or their Google Drive), checks it really is that, saves it locally. */
async function downloadMedia(uid: string, url: string, out: string, maxBytes: number, kind: 'video' | 'audio'): Promise<void> {
  if (isDriveUrl(url)) {
    await fromDrive(uid, url, out, kind === 'video' ? DRIVE_LIMITS.video : DRIVE_LIMITS.audio);
  } else {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new VideoInputError(`Not a valid ${kind} URL: ${url.slice(0, 80)}`);
    }
    // ImageKit videos as their original file (re-encoding uses ImageKit's limited video allowance).
    const res = await safeFetch(new URL(originalVideo(u.toString())), { maxBytes, timeoutMs: 180_000, accept: `${kind}/*` }).catch((e: Error) => {
      throw new VideoInputError(`Couldn't download the ${kind} ${url.slice(0, 80)}: ${e.message}`);
    });
    if (res.body.length >= maxBytes) throw new VideoInputError(`The ${kind} at ${url.slice(0, 80)} is too large (max ${Math.round(maxBytes / 1_000_000)} MB).`);
    await writeFile(out, res.body);
  }
  // ffprobe confirms it's real media with the right kind of stream.
  const probe = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', out], { timeout: 30_000 }).catch(() => ({ stdout: '' }));
  if (!probe.stdout.split('\n').some((l) => l.trim() === kind)) throw new VideoInputError(`The file at ${url.slice(0, 80)} isn't a ${kind} Poppit can use.`);
}

// Cut clips are kept for 2 hours (keyed by user, source, start and length), so a preview and the
// render after it don't download a large raw file twice. The raw download itself is always deleted.
const CLIP_CACHE = () => path.join(tmpdir(), 'poppit-clip-cache');
const CLIP_CACHE_MS = 2 * 60 * 60_000;

async function pruneClipCache() {
  const dir = CLIP_CACHE();
  const files = await readdir(dir).catch(() => [] as string[]);
  await Promise.all(files.map(async (f) => ((await stat(path.join(dir, f)).catch(() => null))?.mtimeMs ?? 0) < Date.now() - CLIP_CACHE_MS && rm(path.join(dir, f), { force: true }).catch(() => {})));
}

/** The seconds of the user's video a clip scene plays, as a small 30 fps MP4 (no sound) at `out`. */
async function prepareClip(uid: string, url: string, start: number, seconds: number, out: string, label: string): Promise<void> {
  const key = createHash('sha256').update(`${uid}|${url}|${start.toFixed(2)}|${seconds.toFixed(2)}`).digest('hex').slice(0, 32);
  const cached = path.join(CLIP_CACHE(), `${key}.mp4`);
  if (await stat(cached).then((st) => Date.now() - st.mtimeMs < CLIP_CACHE_MS).catch(() => false)) return copyFile(cached, out);
  const raw = `${out}.src`;
  try {
    await downloadMedia(uid, url, raw, 400_000_000, 'video');
    await run('ffmpeg', ['-y', '-ss', start.toFixed(2), '-i', raw, '-t', (seconds + 0.5).toFixed(2), '-map', '0:v:0', '-vf', 'scale=w=1920:h=1920:force_original_aspect_ratio=decrease:force_divisible_by=2', '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart', out], { timeout: 10 * 60_000 }).catch((e: Error) => {
      throw new VideoInputError(`${label}: the video couldn't be cut (${e.message.split('\n').pop()?.slice(0, 120)}).`);
    });
    const probe = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { timeout: 30_000 }).catch(() => ({ stdout: '' }));
    if (!(Number(probe.stdout.trim()) > 0.3)) throw new VideoInputError(`${label} starts at ${start}s, after the video ends. Use an earlier start.`);
    await mkdir(CLIP_CACHE(), { recursive: true });
    await copyFile(out, cached).catch(() => {});
    void pruneClipCache();
  } finally {
    await rm(raw, { force: true }).catch(() => {});
  }
}

/** The track's beats, shifted so the video starts on its first strong beat. */
async function musicFor(key: MusicKey): Promise<{ file: string; offset: number; beats: number[] }> {
  const t = MUSIC_TRACKS[key];
  const cues = JSON.parse(await readFile(path.join(/* turbopackIgnore: true */ musicDir(), `${t.file}.music-cues.json`), 'utf8')) as { beats: { time: number }[]; strongCues?: { time: number }[] };
  const offset = Math.max(0, cues.strongCues?.[0]?.time ?? cues.beats[0]?.time ?? 0);
  return { file: path.join(/* turbopackIgnore: true */ musicDir(), `${t.file}.mp3`), offset, beats: cues.beats.map((b) => b.time - offset).filter((b) => b > 0) };
}

async function hyperframes(args: string[], cwd: string, timeout = 120_000) {
  return run(hfBin(), args, { cwd, env: hfEnv(), timeout, maxBuffer: 20 * 1024 * 1024 });
}

/** Errors from `hyperframes check --json`, as short lines. */
function checkErrors(raw: string): string[] {
  const json = JSON.parse(raw.slice(raw.indexOf('{')));
  const out: string[] = [];
  const walk = (x: unknown) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') {
      for (const [k, v] of Object.entries(x)) {
        if (['errors', 'findings', 'issues'].includes(k) && Array.isArray(v)) {
          for (const f of v) if (f && typeof f === 'object' && (f as { severity?: string }).severity === 'error') out.push(`${(f as { code?: string }).code}: ${String((f as { message?: string }).message ?? '').slice(0, 160)}`);
        } else walk(v);
      }
    }
  };
  walk(json);
  return json.ok === false && !out.length ? ['check failed'] : out;
}

type BuildInput = { uid: string; campaignId: string | null; storyboard: Storyboard; brand: Brand | null; brandName: string | null };

/** Writes the Hyperframes project (assets downloaded, files composed) into `dir`. */
async function buildProject(dir: string, input: BuildInput) {
  const sb = input.storyboard;
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await mkdir(path.join(dir, 'compositions'), { recursive: true });
  await copyFile(gsapFile(), path.join(dir, 'assets', 'gsap.min.js'));

  // Images and logo as local files.
  const images: Record<number, { path: string; ratio: number }> = {};
  await Promise.all(
    sb.scenes.map(async (s, i) => {
      if (s.type !== 'image' || !s.image_url) return;
      const size = await downloadImage(input.uid, s.image_url, path.join(dir, 'assets', `img-${i}.jpg`), 1600);
      images[i] = { path: `assets/img-${i}.jpg`, ratio: size.width / Math.max(1, size.height) };
    }),
  );
  // The user's own clips, as local files.
  const clips: Record<number, string> = {};
  await Promise.all(
    sb.scenes.map(async (s, i) => {
      if (s.type !== 'clip' || !s.video_url) return;
      const out = path.join(dir, 'assets', `clip-${i}.mp4`);
      await prepareClip(input.uid, s.video_url, s.clip_start ?? 0, s.duration, out, `Scene ${i + 1} (clip)`);
      clips[i] = `assets/clip-${i}.mp4`;
    }),
  );
  let logo: string | null = null;
  if (input.brand?.logoUrl) {
    logo = await downloadImage(input.uid, input.brand.logoUrl, path.join(dir, 'assets', 'logo.jpg'), 600)
      .then(() => 'assets/logo.jpg')
      .catch(() => null);
  }

  let music: { path: string; offset: number; beats: number[] } | null = null;
  if (sb.music_url) {
    // The user's own soundtrack (no beat map: cuts stay as planned).
    await downloadMedia(input.uid, sb.music_url, path.join(dir, 'assets', 'music.mp3'), 50_000_000, 'audio');
    music = { path: 'assets/music.mp3', offset: 0, beats: [] };
  } else if (sb.music !== 'none' && sb.music in MUSIC_TRACKS) {
    const m = await musicFor(sb.music as MusicKey);
    await copyFile(m.file, path.join(dir, 'assets', 'music.mp3'));
    music = { path: 'assets/music.mp3', offset: m.offset, beats: m.beats };
  }

  // Clips are already cut to their scene, so each plays from its start.
  const cut = { ...sb, scenes: sb.scenes.map((s, i) => (clips[i] ? { ...s, clip_start: 0 } : s)) };
  const comp = composeVideo({ storyboard: cut, images, clips, logo, colors: brandColors(input.brand), brandName: input.brandName, music });
  for (const [file, content] of Object.entries(comp.files)) await writeFile(path.join(dir, file), content);

  return comp;
}

/** Hyperframes' own check must pass before anything is rendered. */
async function gate(dir: string) {
  const check = await hyperframes(['check', '--json'], dir).catch((e: { stdout?: string }) => ({ stdout: e.stdout ?? '' }));
  let problems: string[] = [];
  try {
    problems = checkErrors(check.stdout);
  } catch {
    problems = [];
  }
  if (problems.length) throw new Error(`The video didn't pass its check: ${problems.slice(0, 4).join(' · ')}`);
}

/** Builds and renders the video, uploads it, and returns its URLs. */
export function renderVideo(input: BuildInput & { name: string }): Promise<RenderedVideo> {
  return serial(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'poppit-video-'));
    try {
      const comp = await buildProject(dir, input);
      await gate(dir);
      const out = path.join(dir, 'video.mp4');
      try {
        await hyperframes(['render', '-o', out, '--quality', 'delivery', '--quiet', '--no-best-effort'], dir, RENDER_TIMEOUT_MS);
      } catch (e) {
        const err = e as { stderr?: string; stdout?: string; message?: string };
        const why = `${err.stderr ?? ''}\n${err.stdout ?? ''}`.match(/(Render blocked[^\n]*|Error[^\n]*)/)?.[0] ?? err.message ?? 'unknown error';
        throw new Error(`Rendering failed: ${why.slice(0, 300)}`);
      }

      // Thumbnail: the end of the hook (its line fully on screen).
      const posterAt = Math.min(Math.max(1, (comp.cuts[1] ?? 2) - 0.4), comp.duration - 0.1);
      const poster = path.join(dir, 'poster.jpg');
      await run('ffmpeg', ['-y', '-ss', posterAt.toFixed(2), '-i', out, '-frames:v', '1', '-q:v', '3', poster], { timeout: 30_000 }).catch(() => null);

      const folder = storageFolder(input.uid, input.campaignId, 'videos');
      const stored = await uploadFile({ data: await readFile(out), name: `${input.name}.mp4`, folder, mimeType: 'video/mp4', tags: ['generated', 'video-editor'] });
      const posterFile = await readFile(poster).catch(() => null);
      const posterStored = posterFile ? await uploadFile({ data: posterFile, name: `${input.name}-poster.jpg`, folder: storageFolder(input.uid, input.campaignId, 'images'), mimeType: 'image/jpeg', tags: ['poster', 'video-editor'] }).catch(() => null) : null;
      return { url: stored.url, fileId: stored.fileId, name: stored.name, posterUrl: posterStored?.url ?? null, duration: comp.duration, width: comp.width, height: comp.height };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}

/**
 * Still frames of every scene (each at the moment its content has settled), as small JPEG data
 * URLs, for the Video Studio's preview. Nothing is uploaded or saved.
 */
export function previewVideo(input: BuildInput): Promise<{ frames: { scene: number; at: number; image: string }[]; duration: number }> {
  return serial(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'poppit-preview-'));
    try {
      const comp = await buildProject(dir, input);
      await gate(dir);
      const times = comp.cuts.map((start, i) => {
        const end = comp.cuts[i + 1] ?? comp.duration;
        return Number(Math.min(end - 0.35, start + Math.max(0.9, (end - start) * 0.55)).toFixed(2));
      });
      const outDir = path.join(dir, 'snaps');
      await hyperframes(['snapshot', '--at', times.join(','), '--no-end', '-o', outDir], dir, 150_000);
      const files = (await readdir(outDir)).filter((f) => /\.png$/i.test(f)).sort((a, b) => parseFloat(a.replace(/[^\d.]/g, '')) - parseFloat(b.replace(/[^\d.]/g, '')));
      const frames = await Promise.all(
        files.slice(0, times.length).map(async (f, i) => {
          const jpg = await sharp(path.join(outDir, f)).resize(360, 360, { fit: 'inside' }).jpeg({ quality: 78 }).toBuffer();
          return { scene: i, at: times[i], image: `data:image/jpeg;base64,${jpg.toString('base64')}` };
        }),
      );
      return { frames, duration: comp.duration };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}
