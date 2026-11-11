import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, BarChart3, Bot, CalendarDays, Check, Images, MessageCircle, Monitor, Sparkles, Wand2 } from 'lucide-react';
import { Logo } from '@/components/brand/logo';
import { PLANS, PLAN_IDS, formatPrice } from '@/lib/plans';

// The public landing page (signed-out visitors at /). Explains Poppit in one scroll: the AI team,
// how a request becomes published posts, what's inside, and the plans.

const AGENTS = [
  { name: 'Master Agent', job: 'Plans the work and leads the team', color: '#FF5C5C', tint: '#FFECEC', x: '8%', y: '10%' },
  { name: 'Research Agent', job: 'Finds trends and competitor moves', color: '#2E8FE6', tint: '#E5F3FF', x: '64%', y: '6%' },
  { name: 'Creator Agent', job: 'Writes posts and makes images', color: '#E89B00', tint: '#FFF4D9', x: '4%', y: '62%' },
  { name: 'Scheduler Agent', job: 'Schedules at the best times', color: '#7C5CFF', tint: '#EFEAFF', x: '58%', y: '70%' },
];

const STEPS = [
  { title: 'Tell the Master Agent what you need', body: '“Launch week posts for our new oat latte, publish Friday at 9.” It plans the work and assigns it.', Icon: MessageCircle },
  { title: 'Your team gets to work', body: 'Research checks what’s trending, Creator writes the posts and makes the images, all in your brand’s voice.', Icon: Wand2 },
  { title: 'Posts go out on time', body: 'The Scheduler books them on Instagram and YouTube. Analytics tells you what worked.', Icon: CalendarDays },
];

const FEATURES = [
  { title: 'An AI team, not a chatbot', body: 'Five agents with their own jobs, working in parallel and reporting back.', Icon: Bot, color: '#FF5C5C' },
  { title: 'Posts and calendar', body: 'Write, preview per platform, and drag posts to a new time.', Icon: CalendarDays, color: '#2E8FE6' },
  { title: 'Real analytics', body: 'Views, engagement and success rate from your own accounts. No made-up numbers.', Icon: BarChart3, color: '#E2559C' },
  { title: 'Brand profile', body: 'Tell it once: your voice, audience and offers. Every agent follows it.', Icon: Sparkles, color: '#E89B00' },
  { title: 'Media library', body: 'Every upload, AI image and edit in one place, ready for the next post.', Icon: Images, color: '#0EA5A4' },
  { title: 'A browser you can watch', body: 'See the agents browse live, and log in for them when a site asks.', Icon: Monitor, color: '#7C5CFF' },
];

export function LandingPage() {
  return (
    <div className="min-h-dvh bg-[#F4F2F9] text-[#20212A]">
      {/* Top bar */}
      <header className="sticky top-0 z-30 border-b border-[#20212A]/[0.05] bg-[#F4F2F9]/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Link href="/" aria-label="Poppit home">
            <Logo height={30} priority />
          </Link>
          <nav className="ml-auto flex items-center gap-1 sm:gap-2" aria-label="Main">
            <a href="#how" className="hidden rounded-xl px-3 py-2 text-sm font-medium text-[#20212A]/65 hover:text-[#20212A] sm:block">
              How it works
            </a>
            <a href="#pricing" className="hidden rounded-xl px-3 py-2 text-sm font-medium text-[#20212A]/65 hover:text-[#20212A] sm:block">
              Pricing
            </a>
            <Link href="/sign-in" className="rounded-xl px-3 py-2 text-sm font-semibold text-[#20212A] hover:bg-white">
              Sign in
            </Link>
            <Link href="/sign-up" className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#20212A] px-4 text-sm font-semibold text-white transition hover:bg-[#33343f]">
              Get started
            </Link>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 pb-16 pt-12 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:pt-20">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#7C5CFF] ring-1 ring-[#7C5CFF]/15">
            <Sparkles className="size-3.5" /> AI social media team
          </span>
          <h1 className="mt-5 text-[40px] font-bold leading-[1.05] tracking-tight text-balance sm:text-[56px]">
            Your social media, run by a team of <span className="text-[#FF5C5C]">AI agents</span>.
          </h1>
          <p className="mt-5 max-w-xl text-lg text-[#20212A]/65">
            Tell Poppit what you need. Its agents research, write, design and schedule your posts for Instagram and YouTube, then show you what worked.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/sign-up" className="inline-flex h-12 items-center gap-2 rounded-2xl bg-[#20212A] px-6 font-semibold text-white shadow-[0_14px_30px_-14px_rgba(32,33,42,0.8)] transition hover:bg-[#33343f]">
              Start free <ArrowRight className="size-4" />
            </Link>
            <a href="#how" className="inline-flex h-12 items-center rounded-2xl bg-white px-6 font-semibold text-[#20212A] ring-1 ring-[#20212A]/10 transition hover:ring-[#20212A]/25">
              See how it works
            </a>
          </div>
          <p className="mt-4 text-sm text-[#20212A]/45">Free plan, no card needed.</p>
        </div>

        <div className="relative">
          <div className="overflow-hidden rounded-[32px] bg-white p-2 shadow-[0_30px_80px_-40px_rgba(32,33,42,0.5)] ring-1 ring-[#20212A]/[0.05]">
            <Image src="/offices/Six-Desk Creative Studio Grid.png" alt="Poppit’s AI team at work in their office" width={1234} height={1275} priority className="h-auto w-full rounded-[26px]" />
          </div>
          {AGENTS.map((a) => (
            <span
              key={a.name}
              className="absolute hidden items-center gap-2 rounded-2xl bg-white/95 px-3 py-2 text-xs shadow-lg ring-1 ring-[#20212A]/[0.06] backdrop-blur sm:flex"
              style={{ left: a.x, top: a.y }}
            >
              <span className="size-2.5 rounded-full" style={{ background: a.color }} />
              <span>
                <strong className="block font-semibold">{a.name}</strong>
                <span className="text-[#20212A]/55">{a.job}</span>
              </span>
            </span>
          ))}
        </div>
      </section>

      {/* Platforms */}
      <section className="border-y border-[#20212A]/[0.05] bg-white/60">
        <p className="mx-auto max-w-6xl px-4 py-5 text-center text-sm text-[#20212A]/55 sm:px-6">
          Publishes to <strong className="text-[#20212A]">Instagram</strong> and <strong className="text-[#20212A]">YouTube</strong> through your own connected accounts.
        </p>
      </section>

      {/* How it works */}
      <section id="how" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-20 sm:px-6">
        <h2 className="text-3xl font-bold tracking-tight text-balance sm:text-4xl">From one message to posts that go out on time</h2>
        <ol className="mt-10 grid gap-4 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="rounded-[28px] bg-white p-6 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04]">
              <div className="flex items-center gap-3">
                <span className="flex size-11 items-center justify-center rounded-2xl bg-[#F4F2F9] text-[#20212A]">
                  <s.Icon className="size-5" />
                </span>
                <span className="text-sm font-semibold text-[#20212A]/40">Step {i + 1}</span>
              </div>
              <h3 className="mt-4 text-lg font-semibold">{s.title}</h3>
              <p className="mt-2 text-[#20212A]/60">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Features */}
      <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
        <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Everything in one place</h2>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-[28px] bg-white p-6 ring-1 ring-[#20212A]/[0.04]">
              <f.Icon className="size-6" style={{ color: f.color }} />
              <h3 className="mt-4 font-semibold">{f.title}</h3>
              <p className="mt-1.5 text-sm text-[#20212A]/60">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="scroll-mt-20 bg-white py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">Simple plans</h2>
          <p className="mt-2 text-[#20212A]/60">Start free. Upgrade when your team needs more.</p>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {PLAN_IDS.map((id) => {
              const p = PLANS[id];
              return (
                <div key={id} className={`flex flex-col rounded-[28px] p-6 ring-1 ${p.highlight ? 'bg-[#20212A] text-white ring-[#20212A]' : 'bg-[#F4F2F9] ring-[#20212A]/[0.05]'}`}>
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg font-semibold">{p.name}</h3>
                    {p.highlight && <span className="rounded-full bg-[#FF5C5C] px-2 py-0.5 text-[11px] font-semibold">Most popular</span>}
                  </div>
                  <p className={`mt-1 text-sm ${p.highlight ? 'text-white/65' : 'text-[#20212A]/55'}`}>{p.tagline}</p>
                  <p className="mt-5 text-4xl font-bold tracking-tight">
                    {formatPrice(p)}
                    <span className={`text-base font-medium ${p.highlight ? 'text-white/55' : 'text-[#20212A]/45'}`}> / month</span>
                  </p>
                  <ul className="mt-5 grid gap-2 text-sm">
                    {p.features.map((f) => (
                      <li key={f} className="flex gap-2">
                        <Check className={`mt-0.5 size-4 shrink-0 ${p.highlight ? 'text-[#A98BFF]' : 'text-[#1FA97A]'}`} /> {f}
                      </li>
                    ))}
                  </ul>
                  <Link
                    href="/sign-up"
                    className={`mt-6 inline-flex h-11 items-center justify-center rounded-2xl text-sm font-semibold transition ${p.highlight ? 'bg-white text-[#20212A] hover:bg-white/90' : 'bg-[#20212A] text-white hover:bg-[#33343f]'}`}
                  >
                    {p.priceInr === 0 ? 'Start free' : `Choose ${p.name}`}
                  </Link>
                </div>
              );
            })}
          </div>
          <p className="mt-4 text-xs text-[#20212A]/45">Publishes straight to your own YouTube and Instagram accounts.</p>
        </div>
      </section>

      {/* Final call */}
      <section className="mx-auto max-w-6xl px-4 py-20 text-center sm:px-6">
        <h2 className="text-3xl font-bold tracking-tight text-balance sm:text-4xl">Hand your social media to a team that never sleeps</h2>
        <Link href="/sign-up" className="mt-8 inline-flex h-12 items-center gap-2 rounded-2xl bg-[#FF5C5C] px-6 font-semibold text-white shadow-[0_14px_30px_-14px_rgba(255,92,92,0.9)] transition hover:brightness-105">
          Get started free <ArrowRight className="size-4" />
        </Link>
      </section>

      <footer className="border-t border-[#20212A]/[0.06]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-8 text-sm text-[#20212A]/50 sm:px-6">
          <Logo height={22} />
          <span>© {new Date().getFullYear()} Poppit</span>
          <span className="ml-auto flex gap-4">
            <Link href="/sign-in" className="hover:text-[#20212A]">
              Sign in
            </Link>
            <a href="#pricing" className="hover:text-[#20212A]">
              Pricing
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}
