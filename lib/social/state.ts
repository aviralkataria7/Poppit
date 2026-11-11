import 'server-only';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// The OAuth "state" for connecting a platform: who started it, for which platform, until when,
// signed with a key derived from INTEGRATIONS_ENCRYPTION_KEY. Signed (not a cookie) because the
// platform may send the user back on a different address than the app (Instagram needs https, so
// in local development its callback comes through an https tunnel where the app's cookies aren't).

const TTL_MS = 10 * 60_000;

function key() {
  const secret = process.env.INTEGRATIONS_ENCRYPTION_KEY;
  if (!secret) throw new Error('INTEGRATIONS_ENCRYPTION_KEY is missing.');
  return createHmac('sha256', secret).update('poppit-oauth-state').digest();
}

const sign = (body: string) => createHmac('sha256', key()).update(body).digest('base64url');

export function createState(uid: string, platform: string): string {
  const body = Buffer.from(JSON.stringify({ u: uid, p: platform, e: Date.now() + TTL_MS, n: randomBytes(9).toString('base64url') })).toString('base64url');
  return `${body}.${sign(body)}`;
}

/** The uid that started this connection, or null if the state is forged, for another platform or expired. */
export function readState(state: string | null, platform: string): string | null {
  const [body, sig] = (state ?? '').split('.');
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, 'base64url').toString()) as { u?: string; p?: string; e?: number };
    return s.u && s.p === platform && typeof s.e === 'number' && s.e > Date.now() ? s.u : null;
  } catch {
    return null;
  }
}
