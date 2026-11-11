import { cache } from 'react';
import { getAdminDb } from './firebase-admin';
import { getPostingAccounts } from './integrations/store';

// Server-only reads for the Overview page. Collections are scoped by `campaignId`
// and filtered/sorted in memory so no composite Firestore indexes are needed. Accounts are the
// YouTube and Instagram accounts the user connected (Settings → Integrations).
//
//   posts    { campaignId, title, platform, status: 'draft'|'scheduled'|'published', scheduledAt?: Timestamp }
//   activity { campaignId, type, message, createdAt: Timestamp }

export type Platform = 'instagram' | 'youtube';

export type UpcomingPost = { id: string; title: string; platform: Platform; scheduledAt: number };
export type ActivityItem = { id: string; type: string; message: string; createdAt: number };

export type Overview = {
  counts: { posts: number; scheduled: number; published: number; accounts: number };
  upcoming: UpcomingPost[];
  activity: ActivityItem[];
};

const millis = (v: unknown) => (v as { toMillis?: () => number })?.toMillis?.() ?? 0;

export const getOverview = cache(async (uid: string, campaignId: string): Promise<Overview> => {
  const db = getAdminDb();
  const [posts, accounts, activity] = await Promise.all([
    db.collection('posts').where('campaignId', '==', campaignId).get(),
    getPostingAccounts(uid).catch(() => ({ accounts: [] })),
    db.collection('activity').where('campaignId', '==', campaignId).get(),
  ]);

  const now = Date.now();
  const all = posts.docs.map((d) => ({ id: d.id, ...d.data() }) as { id: string; title?: string; platform?: Platform; status?: string; scheduledAt?: unknown });
  const scheduled = all.filter((p) => p.status === 'scheduled');

  return {
    counts: {
      posts: all.length,
      scheduled: scheduled.length,
      published: all.filter((p) => p.status === 'published').length,
      accounts: accounts.accounts.length,
    },
    upcoming: scheduled
      .map((p) => ({ id: p.id, title: p.title || 'Untitled post', platform: p.platform ?? 'instagram', scheduledAt: millis(p.scheduledAt) }))
      .filter((p) => p.scheduledAt >= now)
      .sort((a, b) => a.scheduledAt - b.scheduledAt)
      .slice(0, 5),
    activity: activity.docs
      .map((d) => { const a = d.data(); return { id: d.id, type: a.type ?? 'info', message: a.message ?? '', createdAt: millis(a.createdAt) }; })
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 6),
  };
});
