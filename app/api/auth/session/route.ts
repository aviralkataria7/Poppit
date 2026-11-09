import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb } from '@/lib/firebase-admin';
import { SESSION_COOKIE, SESSION_DEFAULT_MS, SESSION_REMEMBER_MS } from '@/lib/session';

// Sign in: exchange a fresh Firebase ID token for an httpOnly session cookie.
export async function POST(request: Request) {
  const { idToken, remember = true } = await request.json().catch(() => ({}));
  if (typeof idToken !== 'string') {
    return NextResponse.json({ error: 'Missing idToken' }, { status: 400 });
  }
  const expiresIn = remember ? SESSION_REMEMBER_MS : SESSION_DEFAULT_MS;

  const adminAuth = getAdminAuth();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const sessionCookie = await adminAuth.createSessionCookie(idToken, { expiresIn });

    // Save the profile on first sign-in / sign-up; afterwards only track logins.
    const userRef = getAdminDb().collection('users').doc(decoded.uid);
    await getAdminDb().runTransaction(async (tx) => {
      const existing = await tx.get(userRef);
      if (existing.exists) {
        tx.update(userRef, { lastLoginAt: FieldValue.serverTimestamp() });
      } else {
        tx.set(userRef, {
          uid: decoded.uid,
          email: decoded.email ?? null,
          name: decoded.name ?? null,
          photoURL: decoded.picture ?? null,
          provider: decoded.firebase.sign_in_provider, // 'google.com' or 'password'
          createdAt: FieldValue.serverTimestamp(),
          lastLoginAt: FieldValue.serverTimestamp(),
        });
      }
    });

    (await cookies()).set(SESSION_COOKIE, sessionCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      // No maxAge = cookie is cleared when the browser closes.
      ...(remember ? { maxAge: SESSION_REMEMBER_MS / 1000 } : {}),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Session sign-in failed:', error);
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
}

// Sign out: revoke the user's sessions and clear the cookie.
export async function DELETE() {
  const cookieStore = await cookies();
  const cookie = cookieStore.get(SESSION_COOKIE)?.value;
  cookieStore.delete(SESSION_COOKIE);

  if (cookie) {
    try {
      const adminAuth = getAdminAuth();
      const { sub } = await adminAuth.verifySessionCookie(cookie);
      await adminAuth.revokeRefreshTokens(sub);
    } catch {
      // Cookie was already invalid; clearing it is enough.
    }
  }
  return NextResponse.json({ ok: true });
}
