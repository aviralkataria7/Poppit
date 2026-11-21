import 'server-only';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getAdminDb } from '@/lib/firebase-admin';
import { inngest } from '@/lib/inngest/client';
import { recordMedia } from '@/lib/media-library';
import { storageFolder, uploadFile } from '@/lib/storage/imagekit';
import { DriveFileError, addDriveFile, downloadDriveFile } from './files';
import { driveUrl } from './links';

// Copies files from the user's Google Drive into the campaign's Media library (ImageKit), so they
// can be scheduled like any upload: Instagram and YouTube download media from a public URL at
// publishing time, which a Drive link isn't. The file in Drive is left as it is.
//
//   queueDriveImports   the Media page's "From Google Drive": one background job per file
//   importDriveFile     the job (and the Scheduler Agent, for a Drive link it's given): download,
//                       upload, record in the library. Importing the same file twice reuses the copy.

export const DRIVE_IMPORT_EVENT = 'media/import-drive';
export type DriveImportData = { uid: string; campaignId: string; fileId: string };

/** Same as a browser upload's limit. */
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export type ImportedMedia = { url: string; name: string; kind: 'image' | 'video' };

/** The copy already in the library for this Drive file, if it was imported before. */
async function existingCopy(uid: string, campaignId: string, fileId: string): Promise<ImportedMedia | null> {
  const snap = await getAdminDb().collection('users').doc(uid).collection('media').where('driveId', '==', fileId).get();
  const doc = snap.docs.find((d) => d.get('campaignId') === campaignId && !d.get('hidden'));
  return doc ? { url: doc.get('url'), name: doc.get('name'), kind: doc.get('kind') === 'video' ? 'video' : 'image' } : null;
}

/** Copies one Drive file (by id) into the campaign's Media library and returns the stored copy. */
export async function importDriveFile(uid: string, campaignId: string, fileId: string): Promise<ImportedMedia> {
  const existing = await existingCopy(uid, campaignId, fileId);
  if (existing) return existing;

  // Checks access, type and size, and remembers the file for this campaign.
  const file = await addDriveFile(uid, campaignId, { fileId });
  if (file.kind === 'audio') throw new DriveFileError(`"${file.name}" is audio; only videos and images can be posted.`);
  const kind = file.kind;

  const dir = await mkdtemp(path.join(os.tmpdir(), 'poppit-drive-'));
  try {
    const out = path.join(dir, 'file');
    const { mimeType } = await downloadDriveFile(uid, driveUrl(fileId), out, kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES);
    const stored = await uploadFile({
      data: await readFile(out),
      name: file.name,
      folder: storageFolder(uid, campaignId, kind === 'video' ? 'videos' : 'images'),
      mimeType: mimeType || file.mimeType,
      tags: ['drive'],
    });
    // Named as in Drive, so the agents find it by the name the user knows.
    await recordMedia(uid, campaignId, { url: stored.url, fileId: stored.fileId, name: file.name, kind, source: 'upload', width: stored.width, height: stored.height, driveId: fileId });
    return { url: stored.url, name: file.name, kind };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Starts a background import for each file (the same file is only imported once). */
export async function queueDriveImports(uid: string, campaignId: string, fileIds: string[]): Promise<number> {
  const ids = [...new Set(fileIds)].filter((id) => /^[\w-]{10,200}$/.test(id));
  if (!ids.length) return 0;
  await inngest.send(ids.map((fileId) => ({ name: DRIVE_IMPORT_EVENT, id: `drive-import-${uid}-${campaignId}-${fileId}`, data: { uid, campaignId, fileId } satisfies DriveImportData })));
  return ids.length;
}
