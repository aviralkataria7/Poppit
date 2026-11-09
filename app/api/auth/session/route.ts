import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb } from '@/lib/firebase-admin';
import { SESSION_COOKIE, SESSION_MAX_AGE_MS } from '@/lib/session';

// Sign in: exchange a fresh Firebase ID token for an httpOnly session cookie.
export async function POST(request: Request) {
  const { idToken } = await request.json().catch(() => ({}));
  if (typeof idToken !== 'string') {
    return NextResponse.json({ error: 'Missing idToken' }, { status: 400 });
  }

  const adminAuth = getAdminAuth();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const sessionCookie = await adminAuth.createSessionCookie(idToken, {
      expiresIn: SESSION_MAX_AGE_MS,
    });

    // Keep a profile document per user.
    const userRef = getAdminDb().collection('users').doc(decoded.uid);
    const existing = await userRef.get();
    await userRef.set(
      {
        email: decoded.email ?? null,
        name: decoded.name ?? null,
        photoURL: decoded.picture ?? null,
        lastLoginAt: FieldValue.serverTimestamp(),
        ...(existing.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
      },
      { merge: true }
    );

    (await cookies()).set(SESSION_COOKIE, sessionCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_MAX_AGE_MS / 1000,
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
