import type { Metadata } from 'next';
import { redirectIfSignedIn } from '@/lib/session';

export const metadata: Metadata = { title: 'Sign up · Poppit' };

// The form is the back of the flip card in the auth layout
// (components/auth/flip-auth-card.tsx); this page only guards the route.
export default async function SignUpPage() {
  await redirectIfSignedIn();
  return null;
}
