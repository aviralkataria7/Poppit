import type { Metadata } from 'next';
import { redirectIfSignedIn } from '@/lib/session';

export const metadata: Metadata = { title: 'Sign in · Poppit' };

// The form is the front of the flip card in the auth layout
// (components/auth/flip-auth-card.tsx); this page only guards the route.
export default async function SignInPage() {
  await redirectIfSignedIn();
  return null;
}
