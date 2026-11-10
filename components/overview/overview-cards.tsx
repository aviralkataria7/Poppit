import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowUpRight, CalendarPlus, Check, Facebook, FilePen, Instagram, Link2, Linkedin, Send,
  Sparkles, Twitter, Users, Youtube, Music2, type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Campaign } from '@/lib/campaigns';
import type { Office } from '@/lib/offices';
import type { Overview, Platform } from '@/lib/overview';
import { CampaignIconView } from '@/components/campaign/campaign-icons';
import { DateBadge, LocalTime } from './local-time';
import { EndCampaignButton } from './end-campaign-button';

// ---------- shared ----------

const card = 'rounded-[28px] bg-white p-5 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04] sm:p-6';

function CardHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-5 flex items-start justify-between gap-4">
      <div>
        <h2 className="text-lg font-bold tracking-tight text-[#20212A]">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-[#20212A]/50">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

function HeaderLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="group inline-flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1.5 text-sm font-medium text-[#20212A]/55 transition hover:bg-[#F4F2F9] hover:text-[#20212A]">
      {children}
      <ArrowUpRight className="size-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
    </Link>
  );
}

function EmptyState({ art, title, body, cta }: { art: React.ReactNode; title: string; body: string; cta?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-3xl border border-dashed border-[#20212A]/10 bg-gradient-to-b from-[#FAF9FD] to-white px-6 py-9 text-center">
      {art}
      <p className="mt-5 font-semibold text-[#20212A]">{title}</p>
      <p className="mt-1 max-w-xs text-sm text-[#20212A]/50">{body}</p>
      {cta && <div className="mt-5 flex flex-wrap justify-center gap-2">{cta}</div>}
    </div>
  );
}

function PrimaryLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#20212A] px-4 text-sm font-semibold text-white shadow-[0_10px_20px_-10px_rgba(32,33,42,0.7)] transition hover:bg-[#33343f] active:scale-[0.98]">
      {children}
    </Link>
  );
}

function GhostLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#20212A]/10 bg-white px-4 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA] active:scale-[0.98]">
      {children}
    </Link>
  );
}

const PLATFORMS: Record<Platform, { label: string; Icon: LucideIcon; color: string; tint: string }> = {
  instagram: { label: 'Instagram', Icon: Instagram, color: '#E1306C', tint: '#FFE9F1' },
  x: { label: 'X', Icon: Twitter, color: '#20212A', tint: '#EEEEF2' },
  linkedin: { label: 'LinkedIn', Icon: Linkedin, color: '#0A66C2', tint: '#E5F0FB' },
  facebook: { label: 'Facebook', Icon: Facebook, color: '#1877F2', tint: '#E7F0FE' },
  tiktok: { label: 'TikTok', Icon: Music2, color: '#20212A', tint: '#EEEEF2' },
  youtube: { label: 'YouTube', Icon: Youtube, color: '#FF0033', tint: '#FFE8EC' },
};

// ---------- campaign status ----------

export function CampaignStatusCard({ campaign, office, overview }: { campaign: Campaign; office?: Office; overview: Overview }) {
  const { counts } = overview;
  const steps = [
    { label: 'Create your campaign', done: true, href: undefined },
    { label: 'Connect a social account', done: counts.accounts > 0, href: '/dashboard/accounts' },
    { label: 'Create your first post', done: counts.posts > 0, href: '/dashboard/posts' },
    { label: 'Schedule a post', done: counts.scheduled + counts.published > 0, href: '/dashboard/calendar' },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const progress = Math.round((doneCount / steps.length) * 100);
  const live = counts.scheduled + counts.published > 0;
  const nextStep = steps.find((s) => !s.done);

  const stats: { label: string; value: number; Icon: LucideIcon; color: string; tint: string }[] = [
    { label: 'Scheduled', value: counts.scheduled, Icon: CalendarPlus, color: '#2E8FE6', tint: '#E5F3FF' },
    { label: 'Published', value: counts.published, Icon: Send, color: '#1FA97A', tint: '#E2F7EE' },
    { label: 'Accounts', value: counts.accounts, Icon: Users, color: '#E2559C', tint: '#FFE9F4' },
  ];

  return (
    <section className={card}>
      <div className="flex items-center gap-4">
        <div className="relative">
          <CampaignIconView icon={campaign.icon} size={56} className="shadow-[0_10px_20px_-10px_rgba(32,33,42,0.5)]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-lg font-bold tracking-tight text-[#20212A]">{campaign.name}</h2>
            <span
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold',
                live ? 'bg-[#E2F7EE] text-[#1FA97A]' : 'bg-[#FFF4D9] text-[#B87A00]'
              )}
            >
              <span className={cn('size-1.5 rounded-full', live ? 'animate-pulse bg-[#1FA97A]' : 'bg-[#E89B00]')} />
              {live ? 'Live' : 'Setting up'}
            </span>
          </div>
          <p className="mt-0.5 truncate text-sm text-[#20212A]/50">{office ? `${office.name} office` : 'Campaign status'}</p>
        </div>
      </div>

      {/* Stats */}
      <div className="mt-6 grid grid-cols-3 gap-3">
        {stats.map(({ label, value, Icon, color, tint }) => (
          <div key={label} className="rounded-2xl bg-[#FAF9FD] p-3.5 ring-1 ring-[#20212A]/[0.04]">
            <span className="flex size-8 items-center justify-center rounded-xl" style={{ background: tint, color }}>
              <Icon className="size-4" strokeWidth={2.2} />
            </span>
            <p className="mt-3 text-2xl font-bold tabular-nums tracking-tight text-[#20212A]">{value}</p>
            <p className="text-xs font-medium text-[#20212A]/50">{label}</p>
          </div>
        ))}
      </div>

      {/* Setup progress */}
      <div className="mt-6">
        <div className="flex items-baseline justify-between">
          <p className="text-sm font-semibold text-[#20212A]">{doneCount === steps.length ? 'Setup complete 🎉' : 'Get your campaign ready'}</p>
          <p className="text-xs font-medium tabular-nums text-[#20212A]/50">{doneCount}/{steps.length} done</p>
        </div>
        <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-[#F1EEF8]" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Setup progress">
          <div className="h-full rounded-full bg-gradient-to-r from-[#A98BFF] to-[#7C5CFF] transition-[width] duration-700" style={{ width: `${progress}%` }} />
        </div>
        <ul className="mt-4 grid gap-1.5 sm:grid-cols-2">
          {steps.map((s) => {
            const content = (
              <>
                <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full', s.done ? 'bg-[#1FA97A] text-white' : 'border-2 border-[#20212A]/15')}>
                  {s.done && <Check className="size-3" strokeWidth={3} />}
                </span>
                <span className={cn('truncate', s.done ? 'text-[#20212A]/45 line-through decoration-[#20212A]/20' : 'font-medium text-[#20212A]')}>{s.label}</span>
                {!s.done && s === nextStep && <span className="ml-auto shrink-0 rounded-full bg-[#EFEAFF] px-2 py-0.5 text-[10px] font-semibold text-[#7C5CFF]">Next</span>}
              </>
            );
            return (
              <li key={s.label}>
                {s.href && !s.done ? (
                  <Link href={s.href} className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm transition hover:bg-[#F7F6FA]">{content}</Link>
                ) : (
                  <div className="flex items-center gap-2.5 px-2.5 py-2 text-sm">{content}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="mt-4 flex justify-end border-t border-[#20212A]/[0.05] pt-3">
        <EndCampaignButton campaignId={campaign.id} campaignName={campaign.name} status={campaign.status} />
      </div>
    </section>
  );
}

// ---------- upcoming posts ----------

function CalendarArt() {
  return (
    <div className="relative">
      <div className="absolute -inset-6 rounded-full bg-[#E5F3FF] opacity-70 blur-2xl" />
      <svg viewBox="0 0 120 100" className="relative h-24 w-28" aria-hidden>
        <rect x="14" y="16" width="92" height="76" rx="16" fill="#fff" stroke="#20212A" strokeOpacity=".08" strokeWidth="2" />
        <path d="M14 32a16 16 0 0 1 16-16h60a16 16 0 0 1 16 16v6H14z" fill="#2E8FE6" />
        <rect x="36" y="8" width="6" height="16" rx="3" fill="#20212A" />
        <rect x="78" y="8" width="6" height="16" rx="3" fill="#20212A" />
        {[0, 1, 2, 3].map((c) => [0, 1, 2].map((r) => (
          <rect key={`${c}-${r}`} x={26 + c * 19} y={48 + r * 13} width="12" height="8" rx="3" fill={c === 2 && r === 1 ? '#FFCB69' : '#EEF2F8'} />
        )))}
        <circle cx="98" cy="84" r="14" fill="#A98BFF" />
        <path d="M98 77v14M91 84h14" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      </svg>
    </div>
  );
}

export function UpcomingPostsCard({ overview }: { overview: Overview }) {
  const { upcoming, counts } = overview;
  return (
    <section className={card}>
      <CardHeader
        title="Upcoming posts"
        subtitle={upcoming.length ? `${counts.scheduled} scheduled` : 'Your next scheduled posts'}
        action={<HeaderLink href="/dashboard/calendar">Calendar</HeaderLink>}
      />
      {upcoming.length === 0 ? (
        <EmptyState
          art={<CalendarArt />}
          title="No posts scheduled yet"
          body="Create a post and pick a time. It'll show up here, ready to go."
          cta={<><PrimaryLink href="/dashboard/posts"><FilePen className="size-4" /> Create a post</PrimaryLink><GhostLink href="/dashboard/calendar">Open calendar</GhostLink></>}
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {upcoming.map((p) => {
            const pf = PLATFORMS[p.platform] ?? PLATFORMS.instagram;
            return (
              <li key={p.id} className="group flex items-center gap-3.5 rounded-2xl p-2 transition hover:bg-[#FAF9FD]">
                <DateBadge ms={p.scheduledAt} color="#2E8FE6" tint="#E5F3FF" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-[#20212A]">{p.title}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#20212A]/50">
                    <LocalTime ms={p.scheduledAt} format="weekday" /> · <LocalTime ms={p.scheduledAt} format="time" />
                    <span className="text-[#20212A]/25">•</span>
                    <LocalTime ms={p.scheduledAt} format="relative" />
                  </p>
                </div>
                <span className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium" style={{ background: pf.tint, color: pf.color }}>
                  <pf.Icon className="size-3.5" /> <span className="hidden sm:inline">{pf.label}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------- recent activity ----------

const ACTIVITY_STYLE: Record<string, { Icon: LucideIcon; color: string; tint: string }> = {
  post: { Icon: FilePen, color: '#E89B00', tint: '#FFF4D9' },
  scheduled: { Icon: CalendarPlus, color: '#2E8FE6', tint: '#E5F3FF' },
  published: { Icon: Send, color: '#1FA97A', tint: '#E2F7EE' },
  account: { Icon: Link2, color: '#E2559C', tint: '#FFE9F4' },
  agent: { Icon: Sparkles, color: '#FF5C5C', tint: '#FFECEC' },
  info: { Icon: Sparkles, color: '#7C5CFF', tint: '#EFEAFF' },
};

export function RecentActivityCard({ overview }: { overview: Overview }) {
  const { activity } = overview;
  return (
    <section className={card}>
      <CardHeader title="Recent activity" subtitle="What you and your AI agents have been up to" />
      {activity.length === 0 ? (
        <EmptyState
          art={
            <div className="relative">
              <div className="absolute -inset-6 rounded-full bg-[#FFECEC] opacity-80 blur-2xl" />
              <Image src="/brand/icon.svg" alt="" width={88} height={88} unoptimized className="poppit-float relative" />
            </div>
          }
          title="It's quiet in here… for now"
          body="Brief your AI agent and activity like drafts, schedules and new connections will appear here."
          cta={<PrimaryLink href="/dashboard/agent"><Sparkles className="size-4" /> Brief your AI agent</PrimaryLink>}
        />
      ) : (
        <ol className="relative flex flex-col">
          {activity.map((a, i) => {
            const st = ACTIVITY_STYLE[a.type] ?? ACTIVITY_STYLE.info;
            return (
              <li key={a.id} className="relative flex gap-3.5 pb-5 last:pb-0">
                {i < activity.length - 1 && <span aria-hidden className="absolute left-[17px] top-10 bottom-1 w-px bg-[#20212A]/[0.08]" />}
                <span className="relative flex size-9 shrink-0 items-center justify-center rounded-xl" style={{ background: st.tint, color: st.color }}>
                  <st.Icon className="size-4" strokeWidth={2.2} />
                </span>
                <div className="min-w-0 pt-1.5">
                  <p className="text-sm text-[#20212A]">{a.message}</p>
                  <p className="mt-0.5 text-xs text-[#20212A]/45"><LocalTime ms={a.createdAt} format="relative" /></p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
