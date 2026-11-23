import 'server-only';
import { stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LOCAL_IMAGE_EXT, LOCAL_VIDEO_EXT, isLocalFileUrl } from './local-media-url';

// Posting straight from the computer Poppit runs on. When Poppit runs locally (next dev and the
// local worker), videos can be scheduled from a folder on the computer or a Google Drive link and
// are sent to Instagram and YouTube directly at publishing time, so nothing is copied to ImageKit
// or Firebase Storage first (and nothing has to be deleted afterwards). Hosted Poppit can't see
// the user's computer, so it keeps copying media to storage.

/**
 * Whether Poppit runs on the user's own computer. POPPIT_LOCAL_MEDIA=true/false decides; otherwise
 * it's local unless running on Netlify or as a production build.
 */
export function isLocalRun(): boolean {
  const flag = process.env.POPPIT_LOCAL_MEDIA?.trim().toLowerCase();
  if (flag === 'true' || flag === '1') return true;
  if (flag === 'false' || flag === '0') return false;
  return !process.env.NETLIFY && process.env.NODE_ENV !== 'production';
}

export type LocalFile = { url: string; path: string; name: string; kind: 'video' | 'image'; size: number };

/**
 * A video or image on this computer, from a file:// URL or an absolute path ("~/" works too).
 * Only media files in the user's home folder, so a link can't expose anything else.
 */
export async function localFile(ref: string): Promise<LocalFile | null> {
  if (!isLocalRun()) return null;
  let p: string;
  try {
    const raw = ref.trim().replace(/^["']|["']$/g, '');
    p = isLocalFileUrl(raw) ? fileURLToPath(raw) : raw.startsWith('~/') ? path.join(os.homedir(), raw.slice(2)) : raw;
  } catch {
    return null;
  }
  if (!path.isAbsolute(p)) return null;
  p = path.resolve(p);
  const kind = LOCAL_VIDEO_EXT.test(p) ? 'video' : LOCAL_IMAGE_EXT.test(p) ? 'image' : null;
  if (!kind || !p.startsWith(os.homedir() + path.sep)) return null;
  const s = await stat(p).catch(() => null);
  if (!s?.isFile()) return null;
  return { url: pathToFileURL(p).href, path: p, name: path.basename(p), kind, size: s.size };
}

/** The videos and images in a folder on this computer (not its subfolders), sorted by name. */
export async function listLocalFolder(folder: string): Promise<LocalFile[] | null> {
  if (!isLocalRun()) return null;
  const { readdir } = await import('node:fs/promises');
  const dir = path.resolve(folder.trim().replace(/^["']|["']$/g, '').replace(/^~\//, `${os.homedir()}/`));
  if (!path.isAbsolute(dir) || !(dir + path.sep).startsWith(os.homedir() + path.sep)) return null;
  const names = await readdir(dir).catch(() => null);
  if (!names) return null;
  const files = await Promise.all(names.filter((n) => !n.startsWith('.')).map((n) => localFile(path.join(dir, n))));
  return files.filter((f): f is LocalFile => !!f).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
