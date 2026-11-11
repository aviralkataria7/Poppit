import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { decryptSecret, encryptSecret } from '@/lib/integrations/secrets';
import { DIRECT_PLATFORMS, refreshToken, type DirectPlatform, type Token } from './oauth';

// Connected YouTube and Instagram accounts: one per platform per user, in
//   users/{uid}/social/{platform}  { externalId, label, tokenCiphertext, connectedAt, updatedAt }
// Tokens are encrypted (lib/integrations/secrets) and only decrypted on the server. In posts the
// account id is "direct:<platform>", which tells publishing to use the platform's own API.

export type DirectAccount = { id: string; platform: DirectPlatform; label: string; externalId: string; connectedAt: number };

const ref = (uid: string, p: DirectPlatform) => getAdminDb().collection('users').doc(uid).collection('social').doc(p);
export const directAccountId = (p: DirectPlatform) => `direct:${p}`;
export const isDirectAccountId = (id: string) => id.startsWith('direct:');
export const platformOfDirectId = (id: string) => id.slice('direct:'.length) as DirectPlatform;

export async function listDirectAccounts(uid: string): Promise<DirectAccount[]> {
  const docs = await Promise.all(DIRECT_PLATFORMS.map((p) => ref(uid, p).get()));
  return docs.flatMap((d, i) =>
    d.exists && d.get('tokenCiphertext')
      ? [{ id: directAccountId(DIRECT_PLATFORMS[i]), platform: DIRECT_PLATFORMS[i], label: d.get('label') ?? DIRECT_PLATFORMS[i], externalId: d.get('externalId') ?? '', connectedAt: (d.get('connectedAt') as Timestamp | undefined)?.toMillis() ?? 0 }]
      : [],
  );
}

export async function saveDirectAccount(uid: string, p: DirectPlatform, account: { externalId: string; label: string }, token: Token) {
  const now = Timestamp.now();
  await ref(uid, p).set({ externalId: account.externalId, label: account.label, tokenCiphertext: encryptSecret(JSON.stringify(token), uid), connectedAt: now, updatedAt: now });
}

export async function removeDirectAccount(uid: string, p: DirectPlatform) {
  await ref(uid, p).delete();
}

/** A valid access token for the platform (refreshed and saved when needed). Server only. */
export async function directToken(uid: string, p: DirectPlatform): Promise<{ token: Token; externalId: string }> {
  const doc = await ref(uid, p).get();
  const stored = doc.get('tokenCiphertext') as string | undefined;
  if (!stored) throw new Error(`${p} isn’t connected. Connect it in Settings → Integrations.`);
  const token = JSON.parse(decryptSecret(stored, uid)) as Token;
  const fresh = await refreshToken(p, token);
  if (fresh !== token) await doc.ref.update({ tokenCiphertext: encryptSecret(JSON.stringify(fresh), uid), updatedAt: Timestamp.now() });
  return { token: fresh, externalId: String(doc.get('externalId') ?? '') };
}

/** A login whose account still has to be identified (users/{uid}/social/{platform}_pending). */
export async function savePendingLogin(uid: string, p: DirectPlatform, token: Token) {
  await getAdminDb().collection('users').doc(uid).collection('social').doc(`${p}_pending`).set({ tokenCiphertext: encryptSecret(JSON.stringify(token), uid), createdAt: Timestamp.now() });
}

export async function pendingLogin(uid: string, p: DirectPlatform): Promise<Token | null> {
  const doc = await getAdminDb().collection('users').doc(uid).collection('social').doc(`${p}_pending`).get();
  const stored = doc.get('tokenCiphertext') as string | undefined;
  return stored ? (JSON.parse(decryptSecret(stored, uid)) as Token) : null;
}
