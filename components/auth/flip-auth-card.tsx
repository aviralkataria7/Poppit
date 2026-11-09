'use client';

import { usePathname } from 'next/navigation';
import { AuthForm } from '@/components/auth-buttons';
import { AuthCard } from '@/components/auth/auth-ui';

// Sign-in (front) and sign-up (back) live on one 3D card that lives in the
// auth layout, so it stays mounted while the URL switches between
// /sign-in and /sign-up and flips over instead of being swapped out.
// Other auth routes (e.g. /forgot-password) render their page as usual.
export function FlipAuthCard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname !== '/sign-in' && pathname !== '/sign-up') return <>{children}</>;

  const flipped = pathname === '/sign-up';

  return (
    <div className="w-full max-w-[26rem] [perspective:1800px]">
      <div
        className="grid transition-transform duration-700 ease-[cubic-bezier(0.65,0,0.35,1)] [transform-style:preserve-3d] motion-reduce:transition-none"
        style={{ transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)' }}
      >
        <div className="[grid-area:1/1] [backface-visibility:hidden] [&>*]:h-full" inert={flipped} aria-hidden={flipped}>
          <AuthCard title="Welcome back" subtitle="Sign in to keep your posts popping.">
            <AuthForm mode="sign-in" />
          </AuthCard>
        </div>
        <div
          className="[grid-area:1/1] [backface-visibility:hidden] [&>*]:h-full [transform:rotateY(180deg)]"
          inert={!flipped}
          aria-hidden={!flipped}
        >
          <AuthCard title="Create your account" subtitle="Join Poppit and make every post pop.">
            <AuthForm mode="sign-up" />
          </AuthCard>
        </div>
      </div>
      {children}
    </div>
  );
}
