import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { requireUser } from '@/lib/session';
import { ALL_NAV } from '@/components/dashboard/nav';

// Placeholder for sections that aren't built yet, so the sidebar links work.
const sectionFor = (key: string) => ALL_NAV.find((n) => n.key === key && n.key !== 'overview');

export async function generateMetadata({ params }: { params: Promise<{ section: string }> }): Promise<Metadata> {
  const item = sectionFor((await params).section);
  return { title: item ? `${item.label} · Poppit` : 'Poppit' };
}

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  await requireUser();
  const item = sectionFor((await params).section);
  if (!item) notFound();
  const { Icon } = item;

  return (
    <div key={item.key} className="animate-in fade-in slide-in-from-bottom-2 duration-500">
      <section className="relative flex min-h-[60vh] flex-col items-center justify-center overflow-hidden rounded-[28px] bg-white px-6 py-16 text-center shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04]">
        <div aria-hidden className="pointer-events-none absolute -top-24 size-96 rounded-full opacity-60 blur-3xl" style={{ background: item.tint }} />
        <span
          className="relative flex size-20 items-center justify-center rounded-3xl shadow-[0_18px_36px_-16px_var(--c)]"
          style={{ '--c': item.color, background: item.color, color: '#fff' } as React.CSSProperties}
        >
          <Icon className="size-9" strokeWidth={2} />
        </span>
        <span className="relative mt-6 rounded-full px-3 py-1 text-xs font-semibold" style={{ background: item.tint, color: item.color }}>
          Coming soon
        </span>
        <h2 className="relative mt-3 text-2xl font-bold tracking-tight text-[#20212A] sm:text-3xl">{item.label}</h2>
        <p className="relative mt-2 max-w-md text-[#20212A]/55">{item.description}. We&apos;re building this section next.</p>
        <Link
          href="/dashboard"
          className="relative mt-8 inline-flex h-11 items-center gap-2 rounded-2xl border border-[#20212A]/10 bg-white px-4 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA] active:scale-[0.98]"
        >
          <ArrowLeft className="size-4" /> Back to overview
        </Link>
      </section>
    </div>
  );
}
