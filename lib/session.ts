import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getAdminAuth } from './firebase-admin';

export const SESSION_COOKIE = 'session';
const DAY_MS = 24 * 60 * 60 * 1000;
// "Remember me": persistent cookie, 14 days (Firebase's maximum).
export const SESSION_REMEMBER_MS = 14 * DAY_MS;
// Otherwise: browser-session cookie, and the session itself expires after 1 day.
export const SESSION_DEFAULT_MS = DAY_MS;

export type SessionUser = {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
};

// Returns the signed-in user for server components and route handlers, or null.
// Cached so several calls within one request verify the cookie only once.
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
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
});

// Use at the top of every protected page or route: redirects to sign-in when signed out.
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in');
  return user;
}

// Use on the sign-in / sign-up pages: signed-in users go straight to the dashboard.
export async function redirectIfSignedIn() {
  if (await getCurrentUser()) redirect('/dashboard');
}
