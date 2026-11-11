import type { Metadata } from 'next';
import { requireUser } from '@/lib/session';
import { getProfile } from '@/lib/profile';
import { ProfileForm } from '@/components/settings/profile-form';

export const metadata: Metadata = { title: 'Profile · Poppit' };

export default async function ProfilePage() {
  const user = await requireUser();
  const profile = await getProfile(user.uid, user);
  return <ProfileForm initial={{ name: profile.name ?? '', email: profile.email, photo: profile.photo, timeZone: profile.timeZone }} />;
}
