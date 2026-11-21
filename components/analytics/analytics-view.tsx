'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AlertCircle, BarChart3, CheckCircle2, Clock3, ExternalLink, Eye, Link2, RefreshCw, Send, Table2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { summarize } from '@/lib/analytics/summary';
import { TIME_SAVED, engagementOf, viewsOf, type AnalyticsPost, type SyncState } from '@/lib/analytics/types';
import { socialMeta } from '@/components/integrations/social-platforms';
import { card } from '@/components/posts/platforms';
import { canonicalZone } from '@/components/calendar/time';
import { ActivityChart, Donut, OTHER_COLOR, PLATFORM_COLORS, SERIES, TrendChart, dayLabel, fmtCompact, fmtFull, type DonutSlice } from './charts';

// The Analytics page: real numbers from the user's connected YouTube and Instagram accounts (synced into
// the database), for a date range and a campaign. Nothing is estimated except "time saved", which
// is labeled as an estimate with its formula. Metrics a platform didn't report are shown as
// missing, with how many posts the totals cover.

export type RangeDays = 7 | 30 | 90;
const noSubscribe = () => () => {};
const viewerZone = () => canonicalZone(Intl.DateTimeFormat().resolvedOptions().timeZone);

function ago(ms: number) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

const duration = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ''}`);

export function AnalyticsView({
  records,
  outsideCampaign,
  days,
  campaignId,
  campaigns,
  connected,
  sync,
}: {
  records: AnalyticsPost[];
  outsideCampaign: number;
  days: RangeDays;
  campaignId: string | null;
  campaigns: { id: string; name: string }[];
  connected: boolean;
  sync: SyncState & { stale: boolean };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const timeZone = useSyncExternalStore(noSubscribe, viewerZone, () => null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  // Posts deleted on Instagram / YouTube keep their last numbers; the user can leave them out.
  const [hideDeleted, setHideDeleted] = useState(false);
  const deletedCount = useMemo(() => records.filter((r) => r.removedAt).length, [records]);
  const shown = useMemo(() => (hideDeleted ? records.filter((r) => !r.removedAt) : records), [records, hideDeleted]);
  const autoSynced = useRef(false);
  // Re-render the "synced … ago" label once a minute.
  const now = useSyncExternalStore(
    (cb) => {
      const t = setInterval(cb, 60_000);
      return () => clearInterval(t);
    },
    () => Math.floor(Date.now() / 60_000),
    () => 0,
  );

  const navigate = (next: { range?: RangeDays; campaign?: string | null }) => {
    const q = new URLSearchParams();
    q.set('range', String(next.range ?? days));
    const c = next.campaign === undefined ? campaignId : next.campaign;
    q.set('campaign', c ?? 'all');
    startTransition(() => router.push(`${pathname}?${q}`, { scroll: false }));
  };

  const runSync = async (force: boolean) => {
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch('/api/analytics/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force }) });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Sync failed.');
      startTransition(() => router.refresh());
    } catch (e) {
      setSyncError(e instanceof Error ? e.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  // Stale data: sync once in the background when the page opens.
  useEffect(() => {
    if (connected && sync.stale && !autoSynced.current) {
      autoSynced.current = true;
      void runSync(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per visit
  }, [connected, sync.stale]);

  const summary = useMemo(() => (timeZone ? summarize(shown, { days, timeZone }) : null), [shown, days, timeZone]);

  const filters = (
    <div className="flex flex-wrap items-center gap-2.5">
      <div role="radiogroup" aria-label="Date range" className="flex gap-1 rounded-2xl bg-white p-1 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04]">
        {([7, 30, 90] as const).map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={days === r}
            onClick={() => navigate({ range: r })}
            className={cn('inline-flex h-9 items-center rounded-xl px-3.5 text-sm font-medium transition', days === r ? 'bg-[#F4F2F9] text-[#20212A] shadow-sm ring-1 ring-[#20212A]/5' : 'text-[#20212A]/55 hover:text-[#20212A]')}
          >
            {r} days
          </button>
        ))}
      </div>
      <label className="relative">
        <span className="sr-only">Campaign</span>
        <select
          value={campaignId ?? 'all'}
          onChange={(e) => navigate({ campaign: e.target.value === 'all' ? null : e.target.value })}
          className="h-11 appearance-none rounded-2xl bg-white pl-4 pr-9 text-sm font-medium text-[#20212A] shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] outline-none ring-1 ring-[#20212A]/[0.04] focus:ring-2 focus:ring-[#E2559C]/40"
        >
          {campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value="all">All connected accounts</option>
        </select>
        <svg aria-hidden className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-[#20212A]/40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </label>
      {deletedCount > 0 && (
        <button
          type="button"
          aria-pressed={hideDeleted}
          onClick={() => setHideDeleted((v) => !v)}
          title="Posts you deleted on Instagram or YouTube keep the numbers they had."
          className={cn(
            'inline-flex h-11 items-center gap-2 rounded-2xl px-4 text-sm font-medium shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 transition',
            hideDeleted ? 'bg-[#20212A] text-white ring-[#20212A]' : 'bg-white text-[#20212A] ring-[#20212A]/[0.04] hover:bg-[#FAF9FD]',
          )}
        >
          {hideDeleted ? 'Deleted posts hidden' : 'Hide deleted posts'} ({deletedCount})
        </button>
      )}
      {connected && (
        <div className="ml-auto flex items-center gap-2 text-xs text-[#20212A]/50">
          <span aria-live="polite" data-now={now}>{syncing ? 'Syncing…' : sync.syncedAt ? `Synced ${ago(sync.syncedAt)}` : 'Not synced yet'}</span>
          <button
            type="button"
            onClick={() => runSync(true)}
            disabled={syncing}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3 text-sm font-semibold text-[#20212A] shadow-sm ring-1 ring-[#20212A]/[0.06] transition hover:ring-[#E2559C]/40 disabled:opacity-60"
          >
            <RefreshCw className={cn('size-4', syncing && 'animate-spin')} /> Sync
          </button>
        </div>
      )}
    </div>
  );

  if (!connected) {
    return (
      <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
        <section className={cn(card, 'relative flex flex-col items-center overflow-hidden px-6 py-16 text-center')}>
          <div aria-hidden className="pointer-events-none absolute -top-24 size-80 rounded-full bg-[#FFE9F4] opacity-80 blur-3xl" />
          <span className="relative flex size-14 items-center justify-center rounded-2xl bg-[#FFE9F4] text-[#E2559C]">
            <BarChart3 className="size-6" />
          </span>
          <p className="relative mt-4 font-semibold text-[#20212A]">Connect YouTube or Instagram to see your analytics</p>
          <p className="relative mt-1 max-w-md text-sm text-[#20212A]/50">Views, engagement and publishing results come straight from your connected YouTube and Instagram accounts. Nothing is shown until there’s real data.</p>
          <Link href="/dashboard/settings/integrations" className="relative mt-6 inline-flex h-11 items-center gap-2 rounded-2xl bg-[#20212A] px-5 text-sm font-semibold text-white transition hover:bg-[#33343f]">
            <Link2 className="size-4" /> Connect accounts
          </Link>
        </section>
      </div>
    );
  }

  const error = syncError ?? (sync.error && !syncing ? sync.error : null);
  const s = summary;

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
      {filters}

      {error && (
        <p className="flex items-start gap-2 rounded-2xl bg-[#FFF4F4] px-4 py-2.5 text-sm text-[#B42318]" role="alert">
          <AlertCircle className="mt-0.5 size-4 shrink-0" /> Couldn’t sync everything: {error} Showing the last synced data.
        </p>
      )}

      {/* While a new range or campaign loads, the current view stays, dimmed. */}
      <div className={cn('space-y-6 transition-opacity', (pending || !s) && 'opacity-60')} aria-busy={pending || !s}>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <StatTile icon={<Send className="size-5" />} color="#2E8FE6" tint="#E5F3FF" label="Posts published" value={s ? fmtFull(s.published) : '–'} note={s ? (s.failed ? `${s.failed} failed` : 'None failed') : ''} />
          <StatTile
            icon={<Eye className="size-5" />}
            color="#7C5CFF"
            tint="#EFEAFF"
            label="Total views"
            value={s && s.views !== null ? fmtCompact(s.views) : '–'}
            title={s && s.views !== null ? fmtFull(s.views) : undefined}
            note={s ? (s.published === 0 ? 'No posts published' : s.views === null ? (s.coverage.pending ? 'Analytics pending' : 'Not reported by these platforms') : `From ${s.coverage.withViews} of ${s.published} posts`) : ''}
          />
          <StatTile
            icon={<CheckCircle2 className="size-5" />}
            color="#1FA97A"
            tint="#E2F7EE"
            label="Publishing success"
            value={s && s.successRate !== null ? `${Math.round(s.successRate * 1000) / 10}%` : '–'}
            note={s ? (s.successRate === null ? 'Nothing published yet' : `${s.published} of ${s.published + s.failed} went out`) : ''}
          />
          <StatTile
            icon={<Clock3 className="size-5" />}
            color="#E89B00"
            tint="#FFF4D9"
            label="Time saved"
            badge="Estimate"
            value={s ? (s.timeSaved.minutes ? duration(s.timeSaved.minutes) : '–') : '–'}
            note={s ? (s.timeSaved.posts ? `${s.timeSaved.posts} published through Poppit` : 'No posts published through Poppit yet') : ''}
            title={`${TIME_SAVED.perPublishMin} min per post published through Poppit (formatting, uploading and scheduling by hand), plus ${TIME_SAVED.aiContentMin} min for each post the AI team wrote and designed.`}
          />
        </div>

        {campaignId && outsideCampaign > 0 && (
          <p className="text-xs text-[#20212A]/50">
            {outsideCampaign} more post{outsideCampaign === 1 ? '' : 's'} on your accounts weren’t made in this campaign.{' '}
            <button type="button" onClick={() => navigate({ campaign: null })} className="font-semibold text-[#E2559C] hover:underline">
              Show all connected accounts
            </button>
          </p>
        )}

        {s && (
          <>
            <div className="grid gap-4 lg:grid-cols-3">
              <ActivityCard summary={s} />
              <PlatformCard summary={s} />
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <TrendCard summary={s} />
              <TopPosts posts={s.top} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function StatTile({ icon, color, tint, label, value, note, badge, title }: { icon: ReactNode; color: string; tint: string; label: string; value: string; note: string; badge?: string; title?: string }) {
  return (
    <section className={cn(card, 'flex flex-col gap-3 p-4 sm:p-5')} title={title}>
      <div className="flex items-center gap-2">
        <span className="flex size-10 items-center justify-center rounded-2xl" style={{ background: tint, color }}>
          {icon}
        </span>
        {badge && <span className="ml-auto rounded-full bg-[#20212A]/[0.05] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#20212A]/50">{badge}</span>}
      </div>
      <div>
        <p className="text-[28px] font-bold leading-none tracking-tight text-[#20212A] tabular-nums sm:text-[32px]">{value}</p>
        <p className="mt-1.5 text-sm font-medium text-[#20212A]/70">{label}</p>
        <p className="mt-0.5 truncate text-xs text-[#20212A]/45">{note}</p>
      </div>
    </section>
  );
}

function CardHead({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="min-w-[200px] flex-1">
        <h2 className="font-semibold text-[#20212A]">{title}</h2>
        {subtitle && <p className="text-xs text-[#20212A]/45">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-xl bg-[#F4F2F9] p-1">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          onClick={() => onChange(o.v)}
          className={cn('inline-flex h-7 items-center rounded-lg px-2.5 text-xs font-semibold transition', value === o.v ? 'bg-white text-[#20212A] shadow-sm' : 'text-[#20212A]/50 hover:text-[#20212A]')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function ChartEmpty({ text }: { text: string }) {
  return <div className="flex h-[220px] items-center justify-center rounded-2xl bg-[#FAF9FD] px-6 text-center text-sm text-[#20212A]/45">{text}</div>;
}

type S = ReturnType<typeof summarize>;

function ActivityCard({ summary }: { summary: S }) {
  const [table, setTable] = useState(false);
  const any = summary.published + summary.failed > 0;
  return (
    <section className={cn(card, 'p-4 sm:p-5 lg:col-span-2')}>
      <CardHead title="Posting activity" subtitle={`Posts published per day · ${dayLabel(summary.range.from)} – ${dayLabel(summary.range.to)}`}>
        {any && (
          <>
            <span className="flex items-center gap-3 text-xs text-[#20212A]/60">
              <span className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm" style={{ background: SERIES.primary }} /> Published
              </span>
              {summary.failed > 0 && (
                <span className="flex items-center gap-1.5">
                  <AlertCircle className="size-3" style={{ color: SERIES.failed }} /> Failed
                </span>
              )}
            </span>
            <button type="button" onClick={() => setTable((t) => !t)} aria-pressed={table} className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[#20212A]/55 hover:bg-[#F4F2F9] hover:text-[#20212A]">
              {table ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />} {table ? 'Chart' : 'Table'}
            </button>
          </>
        )}
      </CardHead>
      {!any ? (
        <ChartEmpty text="No posts were published in this range." />
      ) : table ? (
        <div className="max-h-[220px] overflow-auto rounded-xl ring-1 ring-[#20212A]/[0.05]">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-[#FAF9FD] text-left text-xs text-[#20212A]/50">
              <tr>
                <th className="px-3 py-2 font-medium">Day</th>
                <th className="px-3 py-2 text-right font-medium">Published</th>
                <th className="px-3 py-2 text-right font-medium">Failed</th>
                <th className="px-3 py-2 text-right font-medium">Views</th>
                <th className="px-3 py-2 text-right font-medium">Engagement</th>
              </tr>
            </thead>
            <tbody>
              {summary.daily
                .filter((d) => d.published || d.failed)
                .map((d) => (
                  <tr key={d.date} className="border-t border-[#20212A]/[0.04] tabular-nums">
                    <td className="px-3 py-1.5">{dayLabel(d.date, { weekday: 'short', month: 'short', day: 'numeric' })}</td>
                    <td className="px-3 py-1.5 text-right">{d.published}</td>
                    <td className="px-3 py-1.5 text-right">{d.failed}</td>
                    <td className="px-3 py-1.5 text-right">{d.views === null ? '–' : fmtFull(d.views)}</td>
                    <td className="px-3 py-1.5 text-right">{d.engagement === null ? '–' : fmtFull(d.engagement)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ActivityChart days={summary.daily} />
      )}
    </section>
  );
}

function TrendCard({ summary }: { summary: S }) {
  const [metric, setMetric] = useState<'views' | 'engagement'>('views');
  const label = metric === 'views' ? 'Views' : 'Engagement';
  const hasData = summary.daily.some((d) => d[metric] !== null);
  const total = metric === 'views' ? summary.views : summary.engagement;
  return (
    <section className={cn(card, 'p-4 sm:p-5 lg:col-span-2')}>
      <CardHead
        title={`${label} trend`}
        subtitle={
          metric === 'views'
            ? 'Running total of the latest views of posts published in this range'
            : `Running total of likes, comments, shares and saves${summary.engagementRate !== null ? ` · ${(summary.engagementRate * 100).toFixed(1)}% engagement rate` : ''}`
        }
      >
        {total !== null && <span className="text-sm font-bold tabular-nums text-[#20212A]">{fmtFull(total)}</span>}
        <Segmented label="Metric" value={metric} onChange={setMetric} options={[{ v: 'views', label: 'Views' }, { v: 'engagement', label: 'Engagement' }]} />
      </CardHead>
      {hasData ? (
        <TrendChart days={summary.daily} metric={metric} label={label} />
      ) : (
        <ChartEmpty
          text={
            summary.published === 0
              ? 'No posts were published in this range.'
              : summary.coverage.pending
                ? `Analytics pending: ${label.toLowerCase()} show up after the next sync (every 6 hours, or press Sync).`
                : `These platforms didn’t report ${label.toLowerCase()} for the posts in this range.`
          }
        />
      )}
      {hasData && summary.coverage.pending > 0 && <p className="mt-2 text-xs text-[#20212A]/45">{summary.coverage.pending} recent post{summary.coverage.pending === 1 ? ' has' : 's have'} no analytics yet, so the last days may grow.</p>}
    </section>
  );
}

function PlatformCard({ summary }: { summary: S }) {
  const viewsReported = summary.platforms.some((p) => p.views !== null);
  const [by, setBy] = useState<'views' | 'posts'>(viewsReported ? 'views' : 'posts');
  const mode = by === 'views' && !viewsReported ? 'posts' : by;

  // Fixed color per platform; anything else folds into "Other".
  const slices: DonutSlice[] = [];
  let other = 0;
  for (const p of summary.platforms) {
    const value = mode === 'views' ? (p.views ?? 0) : p.posts;
    const color = PLATFORM_COLORS[p.platform];
    if (!color) {
      other += value;
      continue;
    }
    const meta = socialMeta(p.platform);
    slices.push({ key: p.platform, label: meta.label, value, color, icon: <meta.Icon className="size-3.5 shrink-0" style={{ color: meta.color }} /> });
  }
  if (other > 0) slices.push({ key: 'other', label: 'Other', value: other, color: OTHER_COLOR });

  return (
    <section className={cn(card, 'p-4 sm:p-5')}>
      <CardHead title="By platform" subtitle={mode === 'views' ? 'Share of views' : 'Share of published posts'}>
        {viewsReported && <Segmented label="Measure" value={mode} onChange={setBy} options={[{ v: 'views', label: 'Views' }, { v: 'posts', label: 'Posts' }]} />}
      </CardHead>
      {summary.platforms.length === 0 ? <ChartEmpty text="No posts were published in this range." /> : <Donut slices={slices} centerLabel={mode === 'views' ? 'views' : 'posts'} format={mode === 'views' ? fmtCompact : fmtFull} />}
    </section>
  );
}

function TopPosts({ posts }: { posts: AnalyticsPost[] }) {
  return (
    <section className={cn(card, 'p-4 sm:p-5')}>
      <CardHead title="Top posts" subtitle="By views, then engagement" />
      {posts.length === 0 ? (
        <ChartEmpty text="Top posts appear here once their numbers have synced." />
      ) : (
        <ol className="space-y-2">
          {posts.map((p, i) => {
            const meta = socialMeta(p.platform);
            const views = viewsOf(p.metrics);
            const engagement = engagementOf(p.metrics);
            return (
              <li key={p.id} className="flex items-center gap-3 rounded-2xl p-1.5 transition hover:bg-[#FAF9FD]">
                <span className="w-4 text-center text-xs font-bold text-[#20212A]/35">{i + 1}</span>
                <span className="relative size-11 shrink-0 overflow-hidden rounded-xl bg-[#F4F2F9]">
                  {p.mediaUrl && !/\.(mp4|mov|webm)(\?|$)/i.test(p.mediaUrl) ? (
                    // eslint-disable-next-line @next/next/no-img-element -- remote post media
                    <img src={p.mediaUrl} alt="" loading="lazy" className="size-full object-cover" />
                  ) : (
                    <span className="flex size-full items-center justify-center" style={{ color: meta.color }}>
                      <meta.Icon className="size-4" />
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-[#20212A]">{p.text.split('\n')[0] || 'Untitled post'}</span>
                  {p.removedAt && (
                    <span className="mt-0.5 inline-flex rounded-full bg-[#FFF4F4] px-2 py-0.5 text-[11px] font-semibold text-[#B42318]">
                      Deleted on {meta.label} · last numbers from {new Date(p.removedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}
                    </span>
                  )}
                  <span className="flex items-center gap-1.5 text-xs text-[#20212A]/50">
                    <meta.Icon className="size-3" style={{ color: meta.color }} />
                    {views !== null ? `${fmtCompact(views)} views` : 'views not reported'}
                    {engagement !== null && ` · ${fmtCompact(engagement)} eng.`}
                  </span>
                </span>
                {p.postUrl && !p.removedAt && (
                  <a href={p.postUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open on ${meta.label}`} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-[#20212A]/40 transition hover:bg-white hover:text-[#E2559C]">
                    <ExternalLink className="size-4" />
                  </a>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

