import Image from 'next/image';
import { Logo } from '@/components/brand/logo';
import { FlipAuthCard } from '@/components/auth/flip-auth-card';

// Layout only: the redirect check lives in each page (see lib/session.ts).
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative grid min-h-dvh overflow-hidden bg-[#FFFBFA] lg:grid-cols-2">
      {/* Soft brand-color blobs across the whole screen */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -left-32 top-16 size-[28rem] rounded-full bg-[#FF7777]/20 blur-3xl" />
        <div className="absolute -left-10 top-1/2 h-48 w-96 rounded-full bg-[#A98BFF]/20 blur-3xl" />
        <div className="absolute bottom-[-10rem] left-1/4 size-[30rem] rounded-full bg-[#FFCB69]/25 blur-3xl" />
        <div className="absolute left-[42%] top-[30%] h-56 w-72 rounded-full bg-[#A98BFF]/25 blur-3xl" />
      </div>

      {/* Form side */}
      {/* Logo and footer are pinned to the edges so the card gets the full height. */}
      <section className="relative flex min-h-dvh items-center justify-center px-5 pb-12 pt-20 sm:px-10 lg:py-12">
        <div className="absolute left-5 top-5 sm:left-10 sm:top-7">
          <Logo height={36} priority />
        </div>
        <FlipAuthCard>{children}</FlipAuthCard>
        {/* Phones only; on desktop the footer sits at the bottom of the illustration panel. */}
        <p className="absolute inset-x-0 bottom-4 text-center text-xs text-[#20212A]/40 lg:hidden">
          © {new Date().getFullYear()} Poppit
        </p>
      </section>

      {/* Illustration side */}
      <aside className="relative hidden h-dvh p-4 lg:sticky lg:top-0 lg:block">
        <div className="relative flex h-full flex-col items-center justify-center overflow-hidden rounded-[2rem] border border-[#20212A]/10 bg-white/40">
          <div aria-hidden className="pointer-events-none absolute inset-0">
            <div className="absolute right-[-4rem] top-[15%] size-[26rem] rounded-full bg-[#A98BFF]/45 blur-3xl" />
            <div className="absolute left-[10%] top-1/2 size-80 rounded-full bg-[#FF7777]/30 blur-3xl" />
            <div className="absolute bottom-[8%] right-[15%] size-72 rounded-full bg-[#FFCB69]/45 blur-3xl" />
          </div>
          <div className="relative flex flex-col items-center gap-8 px-10 text-center">
            <Image
              src="/brand/icon.svg"
              alt=""
              width={380}
              height={380}
              priority
              unoptimized
              className="poppit-float size-[min(380px,48dvh)] drop-shadow-[0_30px_40px_rgba(32,33,42,0.18)]"
            />
            <div>
              <p className="text-4xl font-bold tracking-tight text-[#20212A]">
                Make every post <span className="text-[#A98BFF]">pop.</span>
              </p>
              <p className="mt-3 text-lg text-[#20212A]/60">Plan, create and share posts people love.</p>
            </div>
          </div>
          <p className="absolute inset-x-0 bottom-5 text-center text-xs text-[#20212A]/40">
            © {new Date().getFullYear()} Poppit
          </p>
        </div>
      </aside>
    </main>
  );
}
