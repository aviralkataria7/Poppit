import 'server-only';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { getSyncState, listAnalyticsPosts, STALE_AFTER_MS, syncAnalytics } from '@/lib/analytics/store';
import { summarize } from '@/lib/analytics/summary';
import { engagementOf, viewsOf, type AnalyticsPost, type Metrics } from '@/lib/analytics/types';
import { ctxOf, type AgentTaskContext } from '../context';

// Analytics Agent tools: real performance data from the user's connected YouTube and Instagram
// accounts (synced into the database; the same numbers as the Analytics page).
//
//   get_analytics_summary   totals, success rate, views / engagement, per platform, per day
//   list_top_posts          best published posts by a metric
//   get_post_analytics      one post's metrics and how they grew (a snapshot per sync)
//   sync_analytics          refresh from the platforms now
//
// Tools return only what the platforms reported; missing metrics are named as missing, never guessed.

const DAYS = z.union([z.literal(7), z.literal(30), z.literal(90)]);
const scopeParam = z.enum(['campaign', 'all']).describe('"campaign": posts made in this campaign only; "all": every post on the connected accounts.');

const fmt = (n: number | null) => (n === null ? 'not reported' : n.toLocaleString('en-US'));
const pct = (n: number | null) => (n === null ? 'n/a' : `${(n * 100).toFixed(1)}%`);

/** Syncs first when the data is stale, so answers use recent numbers. */
async function freshRecords(ctx: AgentTaskContext, days: number, scope: 'campaign' | 'all'): Promise<{ records: AnalyticsPost[]; note: string }> {
  const state = await getSyncState(ctx.uid);
  let note = '';
  if (!state.syncedAt || Date.now() - state.syncedAt > STALE_AFTER_MS) {
    const result = await syncAnalytics(ctx.uid);
    if (!result.ok) note = `Sync failed (${result.error}); using data from ${state.syncedAt ? new Date(state.syncedAt).toISOString() : 'never'}.`;
  }
  const synced = (await getSyncState(ctx.uid)).syncedAt;
  if (!synced) return { records: [], note: note || 'No analytics synced yet.' };
  const records = await listAnalyticsPosts(ctx.uid, { since: Date.now() - (days + 1) * 86_400_000, campaignId: scope === 'campaign' ? ctx.campaignId : null });
  return { records, note: note || `Data synced from the connected accounts at ${new Date(synced).toISOString()}.` };
}

const metricLine = (m: Metrics | null) =>
  m === null
    ? 'analytics pending (no numbers synced yet)'
    : Object.entries(m)
        .filter(([, v]) => v !== null)
        .map(([k, v]) => `${k} ${fmt(v as number)}`)
        .join(', ') || 'no metrics reported by the platform';

export const getAnalyticsSummaryTool = tool({
  name: 'get_analytics_summary',
  description: 'Real performance of the published posts over the last 7, 30 or 90 days: posts published and failed, success rate, views, engagement, per platform and per day.',
  parameters: z.object({ days: DAYS, scope: scopeParam, platform: z.string().nullable().describe('Only this platform (instagram or youtube), or null for all.') }),
  execute: async ({ days, scope, platform }, runContext) => {
    const ctx = ctxOf(runContext);
    const { records, note } = await freshRecords(ctx, days, scope);
    const filtered = platform ? records.filter((r) => r.platform === platform.toLowerCase()) : records;
    const s = summarize(filtered, { days, timeZone: ctx.timeZone ?? 'UTC' });
    if (!s.published && !s.failed) return `${note}\nNo posts were published or failed in the last ${days} days${platform ? ` on ${platform}` : ''}${scope === 'campaign' ? ' in this campaign' : ''}.`;
    const active = s.daily.filter((d) => d.published || d.failed);
    return [
      note,
      `Range: ${s.range.from} to ${s.range.to} (${ctx.timeZone ?? 'UTC'}), scope: ${scope}${platform ? `, platform: ${platform}` : ''}.`,
      `Published: ${s.published}. Failed: ${s.failed}. Success rate: ${pct(s.successRate)}.`,
      `Views: ${fmt(s.views)} (reported by ${s.coverage.withViews} of ${s.published} posts). Engagement (likes+comments+shares+saves): ${fmt(s.engagement)} (reported by ${s.coverage.withEngagement}). Engagement rate: ${pct(s.engagementRate)}.`,
      s.coverage.pending ? `${s.coverage.pending} post(s) have no analytics yet (they appear after the next sync).` : '',
      filtered.some((r) => r.removedAt) ? `${filtered.filter((r) => r.removedAt).length} of these posts were deleted on the platform; their last synced numbers are included. Say so if it matters.` : '',
      `By platform:\n${s.platforms.map((p) => `- ${p.platform}: ${p.posts} posts, views ${fmt(p.views)}, engagement ${fmt(p.engagement)}`).join('\n')}`,
      `Days with posts:\n${active.map((d) => `- ${d.date}: ${d.published} published${d.failed ? `, ${d.failed} failed` : ''}, views ${fmt(d.views)}, engagement ${fmt(d.engagement)}`).join('\n')}`,
    ]
      .filter(Boolean)
      .join('\n');
  },
});

export const listTopPostsTool = tool({
  name: 'list_top_posts',
  description: 'The best published posts by a metric, with their numbers, platform, date and link. Posts without that metric are left out.',
  parameters: z.object({
    days: DAYS,
    scope: scopeParam,
    sort_by: z.enum(['views', 'engagement', 'likes', 'comments', 'shares', 'saves']),
    limit: z.number().int().min(1).max(20),
    platform: z.string().nullable(),
  }),
  execute: async ({ days, scope, sort_by, limit, platform }, runContext) => {
    const ctx = ctxOf(runContext);
    const { records, note } = await freshRecords(ctx, days, scope);
    const value = (r: AnalyticsPost) => (sort_by === 'views' ? viewsOf(r.metrics) : sort_by === 'engagement' ? engagementOf(r.metrics) : (r.metrics?.[sort_by] ?? null));
    const ranked = records
      .filter((r) => r.state === 'published' && (!platform || r.platform === platform.toLowerCase()) && value(r) !== null)
      .sort((a, b) => value(b)! - value(a)!)
      .slice(0, limit);
    if (!ranked.length) return `${note}\nNo published posts with ${sort_by} data in the last ${days} days.`;
    return `${note}\n${ranked
      .map((r, i) => `${i + 1}. [${r.platform}${r.accountName ? ` · ${r.accountName}` : ''}] ${new Date(r.postTime).toISOString().slice(0, 10)} — ${sort_by} ${fmt(value(r))}\n   "${r.text.slice(0, 140).replace(/\s+/g, ' ')}"\n   metrics: ${metricLine(r.metrics)}${r.removedAt ? `\n   DELETED on ${r.platform} (noticed ${new Date(r.removedAt).toISOString().slice(0, 10)}); these are its last numbers` : r.postUrl ? `\n   link: ${r.postUrl}` : ''}\n   post_id: ${r.id}`)
      .join('\n')}`;
  },
});

export const getPostAnalyticsTool = tool({
  name: 'get_post_analytics',
  description: "One published post's latest metrics and how they grew over time (a snapshot per sync). post_id is the post_id from list_top_posts.",
  parameters: z.object({ post_id: z.string() }),
  execute: async ({ post_id }, runContext) => {
    const ctx = ctxOf(runContext);
    const records = await listAnalyticsPosts(ctx.uid, { since: 0 });
    const r = records.find((x) => x.id === post_id || x.externalId === post_id);
    if (!r) return `No post ${post_id} in the synced analytics. Use list_top_posts for valid ids, or sync_analytics first.`;
    const growth = r.history.map((h) => `- ${new Date(h.at).toISOString().slice(0, 16).replace('T', ' ')}: views ${fmt(h.views)}, engagement ${fmt(h.engagement)}`).slice(-12);
    return [
      `Post ${post_id} (${r.platform}${r.accountName ? ` · ${r.accountName}` : ''}), published ${new Date(r.postTime).toISOString().slice(0, 10)}. Numbers from ${r.metricsAt ? new Date(r.metricsAt).toISOString() : 'never'}.`,
      r.removedAt ? `This post was DELETED on ${r.platform} (noticed ${new Date(r.removedAt).toISOString().slice(0, 10)}): the numbers below are the last ones before it was removed. Don't treat it as live.` : '',
      `Latest: ${metricLine(r.metrics)}.`,
      r.postUrl ? `Link: ${r.postUrl}` : '',
      growth.length > 1 ? `Over time:\n${growth.join('\n')}` : 'Only one snapshot so far; growth builds up with each sync.',
    ]
      .filter(Boolean)
      .join('\n');
  },
});

export const syncAnalyticsTool = tool({
  name: 'sync_analytics',
  description: 'Refresh analytics from the connected YouTube and Instagram accounts now (the other tools already do this when the data is older than 30 minutes).',
  parameters: z.object({}),
  execute: async (_args, runContext) => {
    const result = await syncAnalytics(ctxOf(runContext).uid, { force: true });
    return result.ok ? `Synced ${result.synced} published posts from the connected accounts (last 90 days).` : `Sync failed: ${result.error}`;
  },
});

export const ANALYTICS_TOOLS = [getAnalyticsSummaryTool, listTopPostsTool, getPostAnalyticsTool, syncAnalyticsTool];
