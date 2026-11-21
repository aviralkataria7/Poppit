import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { decryptSecret, encryptSecret } from '@/lib/integrations/secrets';
import { appBaseUrl, type Token } from '@/lib/social/oauth';

// Google Drive connection: the user lets Poppit use files they pick (Google Picker) and files
// Poppit creates. Scope drive.file only: Poppit can't see the rest of their Drive. Same Google
// OAuth client as YouTube, separate token, in users/{uid}/social/google_drive (encrypted).
//
// Env: GOOGLE_OAUTH_CLIENT_ID / _SECRET (as YouTube), GOOGLE_PICKER_API_KEY (browser key for the
// Picker). Redirect URI to register on the OAuth client: <NEXT_PUBLIC_APP_URL>/api/drive/callback

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/userinfo.email'];
const ref = (uid: string) => getAdminDb().collection('users').doc(uid).collection('social').doc('google_drive');

export const driveConfigured = () => Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
export const pickerConfigured = () => driveConfigured() && Boolean(process.env.GOOGLE_PICKER_API_KEY);
/** The Google Cloud project number (the Picker's app id): the first part of the OAuth client id. */
export const googleProjectNumber = () => (process.env.GOOGLE_OAUTH_CLIENT_ID ?? '').split('-')[0] || null;

export const driveRedirectUri = (origin: string) => `${appBaseUrl(origin)}/api/drive/callback`;

export function driveAuthorizeUrl(origin: string, state: string): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', process.env.GOOGLE_OAUTH_CLIENT_ID!);
  url.searchParams.set('redirect_uri', driveRedirectUri(origin));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', DRIVE_SCOPES.join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

async function tokenCall(body: Record<string, string>, what: string) {
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body), signal: AbortSignal.timeout(20_000) });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };
  if (!res.ok || !data.access_token) throw new Error(`${what} failed (${res.status}): ${data.error_description ?? data.error ?? 'no token'}`);
  return data;
}

/** Swaps the sign-in code for tokens, checks Drive access was allowed, saves the connection. */
export async function connectDrive(uid: string, code: string, origin: string): Promise<{ email: string | null }> {
  const t = await tokenCall({ code, client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!, redirect_uri: driveRedirectUri(origin), grant_type: 'authorization_code' }, 'Google sign-in');
  if (!t.scope?.includes('drive.file')) throw new Error('Google Drive access wasn’t allowed. Tick the Drive box on Google’s screen.');
  const info: { email?: string } = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(15_000) })
    .then((r) => (r.ok ? (r.json() as Promise<{ email?: string }>) : {}))
    .catch(() => ({}));
  const token: Token = { accessToken: t.access_token!, refreshToken: t.refresh_token ?? null, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
  const now = Timestamp.now();
  await ref(uid).set({ email: info.email ?? null, tokenCiphertext: encryptSecret(JSON.stringify(token), uid), connectedAt: now, updatedAt: now });
  return { email: info.email ?? null };
}

export type DriveStatus = { configured: boolean; pickerReady: boolean; connected: boolean; email: string | null; connectedAt: number | null };

export async function getDriveStatus(uid: string): Promise<DriveStatus> {
  const doc = await ref(uid).get();
  return {
    configured: driveConfigured(),
    pickerReady: pickerConfigured(),
    connected: !!doc.get('tokenCiphertext'),
    email: doc.get('email') ?? null,
    connectedAt: (doc.get('connectedAt') as Timestamp | undefined)?.toMillis() ?? null,
  };
}

/** A valid access token for the user's Drive, or null when it isn't connected. Server only. */
export async function driveAccessToken(uid: string): Promise<string | null> {
  const doc = await ref(uid).get();
  const stored = doc.get('tokenCiphertext') as string | undefined;
  if (!stored) return null;
  const token = JSON.parse(decryptSecret(stored, uid)) as Token;
  if (token.expiresAt && token.expiresAt - Date.now() > 5 * 60_000) return token.accessToken;
  if (!token.refreshToken) return null;
  try {
    const t = await tokenCall({ client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!, refresh_token: token.refreshToken, grant_type: 'refresh_token' }, 'Google token refresh');
    const fresh: Token = { ...token, accessToken: t.access_token!, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
    await doc.ref.update({ tokenCiphertext: encryptSecret(JSON.stringify(fresh), uid), updatedAt: Timestamp.now() });
    return fresh.accessToken;
  } catch (error) {
    // Revoked in the Google account: treat it as disconnected.
    if (/invalid_grant/i.test(String(error))) await doc.ref.delete().catch(() => {});
    throw new Error('Google Drive needs to be connected again (its access was removed). Reconnect it in Settings → Integrations.');
  }
}

/** Disconnects: revokes Poppit's access at Google and forgets the token. */
export async function disconnectDrive(uid: string) {
  const doc = await ref(uid).get();
  const stored = doc.get('tokenCiphertext') as string | undefined;
  if (stored) {
    const token = JSON.parse(decryptSecret(stored, uid)) as Token;
    await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: token.refreshToken ?? token.accessToken }), signal: AbortSignal.timeout(10_000) }).catch(() => {});
  }
  await doc.ref.delete();
}
