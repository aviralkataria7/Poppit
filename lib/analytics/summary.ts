import { TIME_SAVED, engagementOf, viewsOf, type AnalyticsPost } from './types';

// Turns synced analytics records into what the Analytics page and the Analytics Agent show: totals,
// a day-by-day series and a per-platform breakdown, for a date range in the viewer's time zone.
// Pure (no server code). Missing metrics are left out of sums and counted in `coverage`, so a
// total is never padded with zeros that were never reported.

export type DayPoint = { date: string; published: number; failed: number; views: number | null; engagement: number | null };
export type PlatformSlice = { platform: string; posts: number; views: number | null; engagement: number | null };

export type Summary = {
  range: { from: string; to: string; days: number };
  published: number;
  failed: number;
  /** published / (published + failed), or null with nothing attempted. */
  successRate: number | null;
  views: number | null;
  engagement: number | null;
  /** engagement / views over the posts that report both, or null. */
  engagementRate: number | null;
  coverage: { withViews: number; withEngagement: number; pending: number };
  timeSaved: { minutes: number; posts: number; aiPosts: number };
  daily: DayPoint[];
  platforms: PlatformSlice[];
  top: AnalyticsPost[];
};

const formatters = new Map<string, Intl.DateTimeFormat>();
/** The calendar date ("2026-11-12") of a moment in a time zone. */
export function dayKey(ms: number, timeZone: string): string {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    formatters.set(timeZone, f);
  }
  return f.format(new Date(ms));
}

export function shiftDay(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const add = (a: number | null, b: number | null) => (b === null ? a : (a ?? 0) + b);

/** The last `days` days including today, in the time zone. */
export function rangeFor(days: number, timeZone: string, now = Date.now()) {
  const to = dayKey(now, timeZone);
  return { from: shiftDay(to, -(days - 1)), to, days };
}

export function summarize(records: AnalyticsPost[], opts: { days: number; timeZone: string; now?: number }): Summary {
  const range = rangeFor(opts.days, opts.timeZone, opts.now);
  const inRange = records.filter((r) => {
    const k = dayKey(r.postTime, opts.timeZone);
    return k >= range.from && k <= range.to;
  });
  const published = inRange.filter((r) => r.state === 'published');
  const failed = inRange.filter((r) => r.state === 'failed');

  let views: number | null = null;
  let engagement: number | null = null;
  let rateViews = 0;
  let rateEngagement = 0;
  let withViews = 0;
  let withEngagement = 0;
  let pending = 0;
  for (const p of published) {
    if (!p.metrics) {
      pending++;
      continue;
    }
    const v = viewsOf(p.metrics);
    const e = engagementOf(p.metrics);
    if (v !== null) withViews++;
    if (e !== null) withEngagement++;
    views = add(views, v);
    engagement = add(engagement, e);
    if (v !== null && e !== null && v > 0) {
      rateViews += v;
      rateEngagement += e;
    }
  }

  const daily = new Map<string, DayPoint>();
  for (let k = range.from; k <= range.to; k = shiftDay(k, 1)) daily.set(k, { date: k, published: 0, failed: 0, views: null, engagement: null });
  for (const r of inRange) {
    const point = daily.get(dayKey(r.postTime, opts.timeZone));
    if (!point) continue;
    if (r.state === 'failed') {
      point.failed++;
      continue;
    }
    point.published++;
    point.views = add(point.views, viewsOf(r.metrics));
    point.engagement = add(point.engagement, engagementOf(r.metrics));
  }

  const platforms = new Map<string, PlatformSlice>();
  for (const p of published) {
    const slice = platforms.get(p.platform) ?? { platform: p.platform, posts: 0, views: null, engagement: null };
    slice.posts++;
    slice.views = add(slice.views, viewsOf(p.metrics));
    slice.engagement = add(slice.engagement, engagementOf(p.metrics));
    platforms.set(p.platform, slice);
  }

  const viaPoppit = published.filter((p) => p.poppitPostId);
  const aiPosts = viaPoppit.filter((p) => p.aiMade).length;
  // AI content time counts once per Poppit post, however many accounts it went to.
  const aiPostIds = new Set(viaPoppit.filter((p) => p.aiMade).map((p) => p.poppitPostId));
  const minutes = viaPoppit.length * TIME_SAVED.perPublishMin + aiPostIds.size * TIME_SAVED.aiContentMin;

  const score = (p: AnalyticsPost) => [viewsOf(p.metrics) ?? -1, engagementOf(p.metrics) ?? -1];
  const top = published
    .filter((p) => viewsOf(p.metrics) !== null || engagementOf(p.metrics) !== null)
    .sort((a, b) => {
      const [av, ae] = score(a);
      const [bv, be] = score(b);
      return bv - av || be - ae;
    })
    .slice(0, 5);

  return {
    range,
    published: published.length,
    failed: failed.length,
    successRate: published.length + failed.length ? published.length / (published.length + failed.length) : null,
    views,
    engagement,
    engagementRate: rateViews > 0 ? rateEngagement / rateViews : null,
    coverage: { withViews, withEngagement, pending },
    timeSaved: { minutes, posts: viaPoppit.length, aiPosts },
    daily: [...daily.values()],
    platforms: [...platforms.values()].sort((a, b) => (b.views ?? -1) - (a.views ?? -1) || b.posts - a.posts),
    top,
  };
}
