import { cookies } from 'next/headers';
import { getAdminAuth } from './firebase-admin';

export const SESSION_COOKIE = 'session';
export const SESSION_MAX_AGE_MS = 5 * 24 * 60 * 60 * 1000; // 5 days

export type SessionUser = {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
};

// Returns the signed-in user for server components and route handlers, or null.
export async function getCurrentUser(): Promise<SessionUser | null> {
  const cookie = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!cookie) return null;

  try {
    // `true` also rejects sessions revoked after sign-out or account disable.
    const decoded = await getAdminAuth().verifySessionCookie(cookie, true);
    return {
      uid: decoded.uid,
      email: decoded.email,
      name: decoded.name as string | undefined,
      picture: decoded.picture,
    };
  } catch {
    return null;
  }
}
