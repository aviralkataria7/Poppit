'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  inMemoryPersistence,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { Button } from '@/components/ui/button';
import { Field, FormError, GoogleIcon, PasswordField, PrimaryButton, SecondaryButton } from '@/components/auth/auth-ui';

// Trade the Firebase user for a server session cookie. The cookie is the
// source of truth, so the browser-side Firebase login is dropped afterwards.
async function startSession(user: User, remember: boolean) {
  const idToken = await user.getIdToken(true);
  const res = await fetch('/api/auth/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken, remember }),
  });
  await signOut(auth);
  if (!res.ok) throw new Error('session-failed');
}

const ERROR_MESSAGES: Record<string, string> = {
  'auth/invalid-credential': 'Incorrect email or password.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/email-already-in-use': 'An account with this email already exists. Try signing in.',
  'auth/weak-password': 'Password must be at least 8 characters.',
  'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
  'auth/operation-not-allowed': 'This sign-in method is not enabled yet.',
  'auth/account-exists-with-different-credential':
    'This email is already registered with a different sign-in method.',
  'auth/popup-blocked': 'Your browser blocked the sign-in popup. Please allow popups and retry.',
  'auth/network-request-failed': 'Network error. Check your connection and try again.',
};

function errorMessage(err: unknown): string | null {
  const code = (err as { code?: string }).code ?? '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return null;
  return ERROR_MESSAGES[code] ?? 'Something went wrong. Please try again.';
}

export function AuthForm({ mode }: { mode: 'sign-in' | 'sign-up' }) {
  const router = useRouter();
  const uid = useId();
  const [pending, setPending] = useState<'email' | 'google' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remember, setRemember] = useState(true);
  const isSignUp = mode === 'sign-up';

  async function run(kind: 'email' | 'google', action: () => Promise<User>) {
    setPending(kind);
    setError(null);
    try {
      await setPersistence(auth, inMemoryPersistence);
      await startSession(await action(), remember);
      router.replace('/dashboard');
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setPending(null);
    }
  }

  function handleGoogle() {
    run('google', async () => (await signInWithPopup(auth, new GoogleAuthProvider())).user);
  }

  function handleEmail(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get('email')).trim();
    const password = String(form.get('password'));
    const name = String(form.get('name') ?? '').trim();

    run('email', async () => {
      if (!isSignUp) return (await signInWithEmailAndPassword(auth, email, password)).user;
      const { user } = await createUserWithEmailAndPassword(auth, email, password);
      // Set the name before the token is minted so the server can save it.
      if (name) await updateProfile(user, { displayName: name });
      return user;
    });
  }

  const busy = pending !== null;

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={handleEmail} className="flex flex-col gap-4">
        {isSignUp && (
          <Field label="Full name" id={`${uid}-name`} name="name" type="text" autoComplete="name" placeholder="Your name" required disabled={busy} />
        )}
        <Field label="Email" id={`${uid}-email`} name="email" type="email" autoComplete="email" placeholder="you@example.com" required disabled={busy} />
        <PasswordField
          label="Password"
          id={`${uid}-password`}
          name="password"
          autoComplete={isSignUp ? 'new-password' : 'current-password'}
          placeholder={isSignUp ? 'At least 8 characters' : 'Your password'}
          minLength={isSignUp ? 8 : undefined}
          required
          disabled={busy}
        />

        <div className="flex items-center justify-between gap-4 text-sm">
          <label className="flex cursor-pointer select-none items-center gap-2 text-[#20212A]/60">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="size-4 cursor-pointer rounded accent-[#20212A]"
            />
            Remember me
          </label>
          {!isSignUp && (
            <Link href="/forgot-password" className="font-medium text-[#20212A] underline-offset-4 hover:underline">
              Forgot password?
            </Link>
          )}
        </div>

        <FormError>{error}</FormError>

        <PrimaryButton type="submit" disabled={busy}>
          {pending === 'email' ? (isSignUp ? 'Creating account…' : 'Signing in…') : isSignUp ? 'Create account' : 'Sign in'}
        </PrimaryButton>
      </form>

      <div className="flex items-center gap-3 text-xs text-[#20212A]/40">
        <span className="h-px flex-1 bg-[#20212A]/10" />
        or
        <span className="h-px flex-1 bg-[#20212A]/10" />
      </div>

      <SecondaryButton type="button" onClick={handleGoogle} disabled={busy}>
        <GoogleIcon />
        {pending === 'google' ? 'Connecting…' : 'Continue with Google'}
      </SecondaryButton>

      <p className="mt-1 text-center text-[15px] text-[#20212A]/60">
        {isSignUp ? 'Already have an account? ' : "Don't have an account? "}
        <Link href={isSignUp ? '/sign-in' : '/sign-up'} className="font-semibold text-[#20212A] underline-offset-4 hover:underline">
          {isSignUp ? 'Sign in' : 'Sign up'}
        </Link>
      </p>
    </div>
  );
}

export function ForgotPasswordForm() {
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get('email')).trim();
    setStatus('sending');
    setError(null);
    try {
      await sendPasswordResetEmail(auth, email);
      setStatus('sent');
    } catch (err) {
      setError(errorMessage(err));
      setStatus('idle');
    }
  }

  if (status === 'sent') {
    return (
      <div className="flex flex-col gap-4">
        <p className="rounded-xl bg-[#A98BFF]/15 px-4 py-3 text-sm text-[#20212A]">
          If an account exists for that email, a reset link is on its way. Check your inbox (and spam folder).
        </p>
        <Link href="/sign-in" className="text-center text-[15px] font-semibold text-[#20212A] underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <Field label="Email" id="email" name="email" type="email" autoComplete="email" placeholder="you@example.com" required disabled={status === 'sending'} />
      <FormError>{error}</FormError>
      <PrimaryButton type="submit" disabled={status === 'sending'}>
        {status === 'sending' ? 'Sending…' : 'Send reset link'}
      </PrimaryButton>
      <Link href="/sign-in" className="mt-1 text-center text-[15px] font-semibold text-[#20212A] underline-offset-4 hover:underline">
        Back to sign in
      </Link>
    </form>
  );
}

export function SignOutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function handleSignOut() {
    setPending(true);
    await fetch('/api/auth/session', { method: 'DELETE' });
    router.replace('/sign-in');
    router.refresh();
  }

  return (
    <Button variant="outline" onClick={handleSignOut} disabled={pending} className="rounded-xl">
      {pending ? 'Signing out…' : 'Sign out'}
    </Button>
  );
}
