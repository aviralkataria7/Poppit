import Link from 'next/link';
import { Logo } from '@/components/brand/logo';
import { SignOutButton } from '@/components/auth-buttons';
import type { SessionUser } from '@/lib/session';

// Page chrome for signed-in screens: soft brand background + top bar.
export function AppShell({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  const initial = (user.name ?? user.email ?? '?').charAt(0).toUpperCase();
  return (
    <div className="relative min-h-dvh overflow-hidden bg-[#F7F5FB]">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -right-24 -top-24 size-[28rem] rounded-full bg-[#A98BFF]/20 blur-3xl" />
        <div className="absolute -left-32 top-1/3 size-96 rounded-full bg-[#FFCB69]/20 blur-3xl" />
        <div className="absolute bottom-[-8rem] right-1/4 size-96 rounded-full bg-[#FF7777]/12 blur-3xl" />
      </div>

      <header className="relative z-10 border-b border-[#20212A]/8 bg-white/60 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/dashboard" aria-label="Poppit home">
            <Logo height={32} priority />
          </Link>
          <div className="flex items-center gap-3">
            {user.picture ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.picture} alt="" className="size-9 rounded-full ring-2 ring-white" referrerPolicy="no-referrer" />
            ) : (
              <span className="flex size-9 items-center justify-center rounded-full bg-[#A98BFF] text-sm font-semibold text-white">{initial}</span>
            )}
            <SignOutButton />
          </div>
        </div>
      </header>

      <div className="relative">{children}</div>
    </div>
  );
}
