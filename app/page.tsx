import { getCurrentUser } from '@/lib/session';
import { SignInWithGoogleButton, SignOutButton } from '@/components/auth-buttons';

export default async function Home() {
  const user = await getCurrentUser();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-4">
      {user ? (
        <>
          <p className="text-lg">Hello {user.name ?? user.email}</p>
          <SignOutButton />
        </>
      ) : (
        <>
          <p className="text-lg">Sign in to Poppit</p>
          <SignInWithGoogleButton />
        </>
      )}
    </main>
  );
}
