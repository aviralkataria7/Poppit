import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/session';
import { LandingPage } from '@/components/landing/landing-page';

export const metadata: Metadata = {
  title: 'Poppit · Your AI social media team',
  description: 'AI agents that research, write, design and schedule your posts for Instagram and YouTube.',
};

/** Signed in: straight to the dashboard. Everyone else: the landing page. */
export default async function Home() {
  if (await getCurrentUser()) redirect('/dashboard');
  return <LandingPage />;
}
