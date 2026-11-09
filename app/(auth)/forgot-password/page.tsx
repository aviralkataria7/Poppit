import type { Metadata } from 'next';
import { redirectIfSignedIn } from '@/lib/session';
import { ForgotPasswordForm } from '@/components/auth-buttons';
import { AuthCard } from '@/components/auth/auth-ui';

export const metadata: Metadata = { title: 'Reset password · Poppit' };

export default async function ForgotPasswordPage() {
  await redirectIfSignedIn();

  return (
    <AuthCard title="Reset password" subtitle="Enter your email and we'll send you a reset link.">
      <ForgotPasswordForm />
    </AuthCard>
  );
}
