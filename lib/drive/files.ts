import 'server-only';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { driveAccessToken } from './auth';
import { driveIdOf, driveUrl } from './links';

// Files the user chose from Google Drive (Picker, or a link shared "Anyone with the link").
// Poppit keeps only a reference, users/{uid}/driveFiles/{fileId} { name, kind, mimeType, size,
// campaignId }; the file is streamed from Drive into a temporary folder when a video is made, then
// deleted. With Drive connected Poppit reads it as the user (drive.file: only files they picked);
// without, only public links work.

export class DriveFileError extends Error {}

export type DriveKind = 'video' | 'image' | 'audio';
export type DriveFile = { id: string; url: string; name: string; kind: DriveKind; mimeType: string; size: number | null };

export const DRIVE_LIMITS: Record<DriveKind, number> = { video: 2_000_000_000, image: 25_000_000, audio: 60_000_000 };
const API = 'https://www.googleapis.com/drive/v3/files';
const publicDownload = (id: string) => `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
const ref = (uid: string) => getAdminDb().collection('users').doc(uid).collection('driveFiles');

const kindOf = (mime: string): DriveKind | null => (mime.startsWith('video/') ? 'video' : mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : null);
const mb = (n: number) => `${Math.round(n / 1_000_000)} MB`;

type Meta = { name: string; mimeType: string; size: number | null };

async function metaWithToken(token: string, id: string): Promise<Meta | null> {
  const res = await fetch(`${API}/${encodeURIComponent(id)}?fields=name,mimeType,size,trashed&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  if (res.status === 404 || res.status === 403) return null;
  if (!res.ok) throw new Error(`Google Drive answered ${res.status}.`);
  const d = (await res.json()) as { name?: string; mimeType?: string; size?: string; trashed?: boolean };
  if (d.trashed) throw new DriveFileError('That file is in your Drive’s bin.');
  return { name: d.name ?? 'Drive file', mimeType: d.mimeType ?? '', size: d.size ? Number(d.size) : null };
}

/** A public ("Anyone with the link") file's details, from its first byte. */
async function metaPublic(id: string): Promise<Meta | null> {
  const res = await fetch(publicDownload(id), { headers: { Range: 'bytes=0-0' }, redirect: 'follow', signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const type = res?.headers.get('content-type') ?? '';
  if (!res || !res.ok || type.includes('text/html')) {
    await res?.body?.cancel().catch(() => {});
    return null;
  }
  await res.body?.cancel().catch(() => {});
  const size = Number(res.headers.get('content-range')?.split('/')[1]);
  const disp = res.headers.get('content-disposition') ?? '';
  const name = decodeURIComponent(disp.match(/filename\*=UTF-8''([^;]+)/i)?.[1] ?? disp.match(/filename="([^"]+)"/i)?.[1] ?? 'Drive file');
  return { name, mimeType: type.split(';')[0].trim(), size: Number.isFinite(size) ? size : null };
}

const NO_ACCESS =
  'Poppit can’t open that Drive file. Pick it with “From Google Drive” (after connecting Drive in Settings → Integrations), or share it as “Anyone with the link” and paste the link again.';

/** Checks Poppit can read the file and remembers it for this campaign (a reference, not the file). */
export async function addDriveFile(uid: string, campaignId: string | null, input: { fileId?: string; link?: string }): Promise<DriveFile> {
  const id = input.fileId && /^[\w-]{10,200}$/.test(input.fileId) ? input.fileId : input.link ? driveIdOf(input.link) : null;
  if (!id) throw new DriveFileError('That isn’t a Google Drive file link. It should look like drive.google.com/file/d/…');
  const token = await driveAccessToken(uid).catch(() => null);
  const meta = (token ? await metaWithToken(token, id) : null) ?? (await metaPublic(id));
  if (!meta) throw new DriveFileError(NO_ACCESS);
  if (meta.mimeType.startsWith('application/vnd.google-apps')) throw new DriveFileError('That’s a Google Docs/Sheets/Slides file. Pick a video, image or audio file.');
  const kind = kindOf(meta.mimeType);
  if (!kind) throw new DriveFileError('Pick a video, image or audio file.');
  if (meta.size && meta.size > DRIVE_LIMITS[kind]) throw new DriveFileError(`That ${kind} is ${mb(meta.size)}; the limit from Drive is ${mb(DRIVE_LIMITS[kind])}.`);
  const file: DriveFile = { id, url: driveUrl(id), name: meta.name.slice(0, 200), kind, mimeType: meta.mimeType, size: meta.size };
  await ref(uid).doc(id).set({ ...file, campaignId, addedAt: Timestamp.now() });
  return file;
}

/** The Drive files the user added to this campaign, newest first. */
export async function listDriveFiles(uid: string, campaignId: string): Promise<DriveFile[]> {
  const snap = await ref(uid).where('campaignId', '==', campaignId).get();
  return snap.docs
    .sort((a, b) => ((b.get('addedAt') as Timestamp)?.toMillis() ?? 0) - ((a.get('addedAt') as Timestamp)?.toMillis() ?? 0))
    .map((d) => ({ id: d.id, url: d.get('url'), name: d.get('name'), kind: d.get('kind'), mimeType: d.get('mimeType'), size: d.get('size') ?? null }));
}

export async function isUsersDriveFile(uid: string, id: string): Promise<boolean> {
  return /^[\w-]{10,200}$/.test(id) && (await ref(uid).doc(id).get()).exists;
}

/** Streams the file from Drive to `out` (as the user if Drive is connected, else as a public file). */
export async function downloadDriveFile(uid: string, url: string, out: string, maxBytes: number): Promise<{ mimeType: string }> {
  const id = driveIdOf(url);
  if (!id) throw new DriveFileError('Not a Google Drive link.');
  const token = await driveAccessToken(uid).catch(() => null);
  let res: Response | null = null;
  if (token) {
    res = await fetch(`${API}/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30 * 60_000) });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      res = null;
    }
  }
  if (!res) {
    res = await fetch(publicDownload(id), { redirect: 'follow', signal: AbortSignal.timeout(30 * 60_000) }).catch(() => null);
    if (!res?.ok || (res.headers.get('content-type') ?? '').includes('text/html')) {
      await res?.body?.cancel().catch(() => {});
      throw new DriveFileError(`Couldn’t read a Drive file (it may have been deleted, or its sharing changed). ${NO_ACCESS}`);
    }
  }
  const declared = Number(res.headers.get('content-length'));
  if (declared > maxBytes) {
    await res.body?.cancel().catch(() => {});
    throw new DriveFileError(`A Drive file is too large (${mb(declared)}; max ${mb(maxBytes)}).`);
  }
  let seen = 0;
  const cap = new Transform({
    transform(chunk: Buffer, _enc, done) {
      seen += chunk.length;
      done(seen > maxBytes ? new DriveFileError(`A Drive file is too large (max ${mb(maxBytes)}).`) : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(res.body! as import('node:stream/web').ReadableStream), cap, createWriteStream(out));
  } catch (error) {
    await rm(out, { force: true }).catch(() => {});
    throw error;
  }
  return { mimeType: (res.headers.get('content-type') ?? '').split(';')[0] };
}

/** A small preview image of the user's Drive file (as the user, or Drive's public thumbnail). */
export async function driveThumbnail(uid: string, id: string): Promise<Response | null> {
  const token = await driveAccessToken(uid).catch(() => null);
  if (token) {
    const meta = await fetch(`${API}/${encodeURIComponent(id)}?fields=thumbnailLink&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) })
      .then((r) => (r.ok ? (r.json() as Promise<{ thumbnailLink?: string }>) : null))
      .catch(() => null);
    if (meta?.thumbnailLink) {
      const link = meta.thumbnailLink.replace(/=s\d+$/, '=s400');
      const img = await fetch(link, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
      if (img?.ok && (img.headers.get('content-type') ?? '').startsWith('image/')) return img;
    }
  }
  const pub = await fetch(`https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w400`, { redirect: 'follow', signal: AbortSignal.timeout(10_000) }).catch(() => null);
  return pub?.ok && (pub.headers.get('content-type') ?? '').startsWith('image/') ? pub : null;
}
