import 'server-only';
import { cache } from 'react';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb } from '@/lib/firebase-admin';
import { deleteCampaignData } from '@/lib/campaign-admin';

// The user's profile: what they changed in Settings → Profile, on top of what their sign-in
// provider gave (name, photo). Kept on users/{uid}:
//   { displayName, photo (an image data URL, resized in the browser), timeZone, updatedAt }

export type Profile = { name: string | null; photo: string | null; timeZone: string | null; email: string | null };

const userRef = (uid: string) => getAdminDb().collection('users').doc(uid);

export const getProfile = cache(async (uid: string, fallback: { name?: string; picture?: string; email?: string }): Promise<Profile> => {
  const doc = await userRef(uid).get();
  return {
    name: (doc.get('displayName') as string | undefined) || fallback.name || null,
    photo: (doc.get('photo') as string | undefined) || fallback.picture || null,
    timeZone: (doc.get('timeZone') as string | undefined) || null,
    email: fallback.email ?? null,
  };
});

/** The time zone the user picked, if any (agents and schedules use it). */
export async function getProfileTimeZone(uid: string): Promise<string | null> {
  return ((await userRef(uid).get()).get('timeZone') as string | undefined) || null;
}

export async function updateProfile(uid: string, patch: { name?: string; photo?: string | null; timeZone?: string | null }) {
  const fields: Record<string, unknown> = { updatedAt: Timestamp.now() };
  if (patch.name !== undefined) fields.displayName = patch.name;
  if (patch.photo !== undefined) fields.photo = patch.photo;
  if (patch.timeZone !== undefined) fields.timeZone = patch.timeZone;
  await userRef(uid).set(fields, { merge: true });
  // Keep the sign-in account's name in step (photos stay here: data URLs are too long for Auth).
  if (patch.name) await getAdminAuth().updateUser(uid, { displayName: patch.name }).catch(() => {});
}

/**
 * Deletes the account and everything in it: every campaign (posts, files, its browser profile),
 * the user's chats, plans, tasks, drafts, research, integrations and notifications, and the
 * sign-in account itself. Cannot be undone.
 */
export async function deleteAccount(uid: string): Promise<void> {
  const db = getAdminDb();
  const campaigns = await db.collection('campaigns').where('ownerId', '==', uid).get();
  for (const c of campaigns.docs) await deleteCampaignData(uid, c.id);
  // Posts left without a campaign (if any).
  const posts = await db.collection('posts').where('ownerId', '==', uid).get();
  for (const p of posts.docs) await p.ref.delete();
  await db.recursiveDelete(userRef(uid));
  await getAdminAuth().deleteUser(uid);
}
