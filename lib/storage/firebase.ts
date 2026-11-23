import 'server-only';
import { getAdminBucket, storageBucketName } from '@/lib/firebase-admin';

// Files Poppit keeps in the project's Firebase Storage bucket (for example videos too large for
// ImageKit, or re-encoded copies), served by download URLs like
// https://firebasestorage.googleapis.com/v0/b/{bucket}/o/{encoded path}?alt=media&token=…

/** The object path of a download URL in this project's bucket, or null for any other URL. */
export function firebaseStoragePath(url: string): string | null {
  const bucket = storageBucketName();
  if (!bucket) return null;
  try {
    const u = new URL(url);
    if (u.hostname !== 'firebasestorage.googleapis.com') return null;
    const m = u.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
    return m && decodeURIComponent(m[1]) === bucket ? decodeURIComponent(m[2]) : null;
  } catch {
    return null;
  }
}

/** Deletes a stored file by its download URL. False when it isn't in this bucket or is already gone. */
export async function deleteFirebaseFile(url: string): Promise<boolean> {
  const path = firebaseStoragePath(url);
  if (!path) return false;
  try {
    await getAdminBucket().file(path).delete();
    return true;
  } catch (error) {
    if ((error as { code?: number })?.code === 404) return false;
    throw error;
  }
}

/**
 * Uploads a file from this computer for a moment (e.g. for Instagram to download a Reel while
 * publishing) and returns its download URL and a function that deletes it again.
 */
export async function uploadTemporaryFile(localPath: string, objectPath: string, contentType: string): Promise<{ url: string; remove: () => Promise<void> }> {
  const { randomUUID } = await import('node:crypto');
  const bucket = getAdminBucket();
  const token = randomUUID();
  await bucket.upload(localPath, { destination: objectPath, metadata: { contentType, metadata: { firebaseStorageDownloadTokens: token } } });
  const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(objectPath)}?alt=media&token=${token}`;
  return {
    url,
    remove: () =>
      bucket
        .file(objectPath)
        .delete()
        .then(() => {})
        .catch((error) => console.error(`Deleting the temporary file ${objectPath} failed:`, error)),
  };
}
