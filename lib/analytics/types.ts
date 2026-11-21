// Analytics records: posts published on the user's connected YouTube and Instagram accounts (with
// their numbers, read from each platform's API) and posts Poppit couldn't publish, synced into
// users/{uid}/analyticsPosts/{state-platform-externalId}. Shared by the server, the Analytics page
// and the Analytics Agent's tools, so no server code here.
//
// Only real numbers: a metric the platform didn't report is null (never 0), and a post with no
// numbers yet has `metrics: null`. Totals say how many posts reported.

export type Metrics = {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  reach: number | null;
  impressions: number | null;
};

export const METRIC_KEYS = ['views', 'likes', 'comments', 'shares', 'saves', 'reach', 'impressions'] as const;

export type AnalyticsPost = {
  /** `${state}-${platform}-${externalId}`. */
  id: string;
  /** The platform's id for the post (YouTube video id, Instagram media id), or the Poppit post id for failed ones. */
  externalId: string;
  state: 'published' | 'failed';
  platform: string;
  accountId: string | null;
  accountName: string | null;
  text: string;
  mediaUrl: string | null;
  postUrl: string | null;
  /** When it was published (or failed), ms. */
  postTime: number;
  error: string | null;
  /** Latest numbers. null = none reported yet. */
  metrics: Metrics | null;
  metricsAt: number | null;
  /** Snapshots over time (oldest first), trimmed. */
  history: { at: number; views: number | null; engagement: number | null }[];
  /** The Poppit post it was published from (null for posts made outside Poppit). */
  poppitPostId: string | null;
  campaignId: string | null;
  /** Made by the AI team (Creator / Scheduler Agent). */
  aiMade: boolean;
  syncedAt: number;
  /** When Poppit noticed the post was deleted on the platform (its last numbers are kept), or null. */
  removedAt: number | null;
};

export type SyncState = { syncedAt: number | null; error: string | null; windowDays: number | null };

/** Views, or impressions when the platform reports no views. */
export const viewsOf = (m: Metrics | null) => (m ? (m.views ?? m.impressions) : null);

/** Likes + comments + shares + saves (only the ones reported); null if none are. */
export function engagementOf(m: Metrics | null): number | null {
  if (!m) return null;
  const parts = [m.likes, m.comments, m.shares, m.saves].filter((v): v is number => v !== null);
  return parts.length ? parts.reduce((a, b) => a + b, 0) : null;
}

export const hasAnyMetric = (m: Metrics | null) => !!m && METRIC_KEYS.some((k) => m[k] !== null);

/**
 * Time saved, as an estimate (shown as one, with this formula): per account a post was published
 * to through Poppit, 15 minutes of formatting, uploading and scheduling by hand; plus 30 minutes
 * of writing and making the visual when the AI team made it.
 */
export const TIME_SAVED = { perPublishMin: 15, aiContentMin: 30 } as const;
