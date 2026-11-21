import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { fetchPublishedPosts, type SourcePost } from './sources';
import { engagementOf, viewsOf, type AnalyticsPost, type SyncState } from './types';

// Analytics storage and sync. Published posts and their numbers come from the user's connected
// YouTube and Instagram accounts (./sources); posts Poppit couldn't publish come from Poppit's own
// posts. Kept in Firestore so the page loads fast and works between syncs:
//
//   users/{uid}/analyticsPosts/{state-platform-externalId}   one AnalyticsPost per post
//   users/{uid}/meta/analytics                               { syncedAt, error, windowDays }
//
// Each published post is matched to the Poppit post it came from (by the platform's post id, else
// its link), which gives it a campaign and tells whether the AI team made it. Every sync adds a
// snapshot to the post's history, so growth over time builds up.

export const SYNC_WINDOW_DAYS = 90;
/** The page re-syncs on open when the data is older than this. */
export const STALE_AFTER_MS = 30 * 60_000;
/** Manual syncs closer together than this are skipped (platform rate limits). */
const MIN_SYNC_GAP_MS = 60_000;

const db = () => getAdminDb();
const recordsRef = (uid: string) => db().collection('users').doc(uid).collection('analyticsPosts');
const stateRef = (uid: string) => db().collection('users').doc(uid).collection('meta').doc('analytics');
const ms = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : typeof v === 'number' ? v : null);

export async function getSyncState(uid: string): Promise<SyncState> {
  const doc = await stateRef(uid).get();
  return { syncedAt: ms(doc.get('syncedAt')), error: doc.get('error') ?? null, windowDays: doc.get('windowDays') ?? null };
}

function toRecord(doc: FirebaseFirestore.QueryDocumentSnapshot): AnalyticsPost {
  const d = doc.data();
  return {
    id: doc.id,
    externalId: d.externalId ?? '',
    state: d.state === 'failed' ? 'failed' : 'published',
    platform: d.platform ?? 'other',
    accountId: d.accountId ?? null,
    accountName: d.accountName ?? null,
    text: d.text ?? '',
    mediaUrl: d.mediaUrl ?? null,
    postUrl: d.postUrl ?? null,
    postTime: ms(d.postTime) ?? 0,
    error: d.error ?? null,
    metrics: d.metrics ?? null,
    metricsAt: ms(d.metricsAt),
    history: Array.isArray(d.history) ? d.history : [],
    poppitPostId: d.poppitPostId ?? null,
    campaignId: d.campaignId ?? null,
    aiMade: d.aiMade === true,
    syncedAt: ms(d.syncedAt) ?? 0,
    removedAt: ms(d.removedAt),
  };
}

/** Records published or failed since `since` (ms), optionally one campaign's only. */
export async function listAnalyticsPosts(uid: string, opts: { since: number; campaignId?: string | null }): Promise<AnalyticsPost[]> {
  const snap = await recordsRef(uid).where('postTime', '>=', Timestamp.fromMillis(opts.since)).get();
  const all = snap.docs.map(toRecord);
  return opts.campaignId ? all.filter((r) => r.campaignId === opts.campaignId) : all;
}

type PoppitPost = {
  id: string;
  campaignId: string;
  source: string;
  title: string;
  text: string;
  status: string;
  at: number | null;
  error: string | null;
  media: string | null;
  deliveries: { platform: string; accountId: string; label: string; status: string; externalId: string | null; publicUrl: string | null; error: string | null }[];
};

async function loadPoppitPosts(uid: string): Promise<PoppitPost[]> {
  const snap = await db().collection('posts').where('ownerId', '==', uid).get();
  return snap.docs.map((doc) => {
    const d = doc.data();
    const text = [String(d.caption ?? '').trim(), (Array.isArray(d.hashtags) ? d.hashtags : []).join(' ')].filter(Boolean).join('\n\n');
    return {
      id: doc.id,
      campaignId: d.campaignId ?? '',
      source: d.source ?? 'manual',
      title: d.title ?? '',
      text,
      status: d.status ?? 'draft',
      at: ms(d.publishedAt) ?? ms(d.scheduledAt),
      error: d.error ?? null,
      media: Array.isArray(d.media) && d.media[0]?.url ? String(d.media[0].url) : null,
      deliveries: (Array.isArray(d.deliveries) ? d.deliveries : []).map((x: Record<string, unknown>) => ({
        platform: String(x.platform),
        accountId: String(x.accountId),
        label: String(x.label ?? ''),
        status: String(x.status ?? ''),
        externalId: typeof x.externalId === 'string' ? x.externalId : null,
        publicUrl: typeof x.publicUrl === 'string' ? x.publicUrl : null,
        error: typeof x.error === 'string' ? x.error : null,
      })),
    };
  });
}

/** The Poppit post a published post came from, if any. */
function matchPoppit(item: SourcePost, posts: PoppitPost[]): PoppitPost | null {
  return posts.find((p) => p.deliveries.some((d) => d.platform === item.platform && ((d.externalId && d.externalId === item.externalId) || (d.publicUrl && d.publicUrl === item.postUrl)))) ?? null;
}

const docId = (state: string, platform: string, id: string) => `${state}-${platform}-${id}`.replace(/\//g, '_');

export type SyncResult = { ok: true; synced: number; skipped?: boolean } | { ok: false; error: string };

/**
 * Reads the last `days` days of posts and their numbers from the connected accounts and saves them,
 * adding a snapshot to each post's history. Safe to call often: recent syncs are skipped unless `force`.
 */
export async function syncAnalytics(uid: string, opts: { days?: number; force?: boolean } = {}): Promise<SyncResult> {
  const days = opts.days ?? SYNC_WINDOW_DAYS;
  const state = await getSyncState(uid);
  if (!opts.force && state.syncedAt && Date.now() - state.syncedAt < MIN_SYNC_GAP_MS) return { ok: true, synced: 0, skipped: true };

  const now = Date.now();
  const since = now - days * 86_400_000;
  try {
    const [source, posts, existing] = await Promise.all([fetchPublishedPosts(uid, since), loadPoppitPosts(uid), listAnalyticsPosts(uid, { since: since - 86_400_000 })]);
    if (!source.connected) return { ok: false, error: 'Connect YouTube or Instagram in Settings → Integrations to see analytics.' };
    const history = new Map(existing.map((r) => [r.id, r.history]));
    const known = new Map(existing.map((r) => [r.id, r]));
    const seen = new Set<string>();

    let batch = db().batch();
    let pending = 0;
    const commitIfFull = async () => {
      if (++pending === 400) {
        await batch.commit();
        batch = db().batch();
        pending = 0;
      }
    };

    for (const item of source.posts) {
      const id = docId('published', item.platform, item.externalId);
      seen.add(id);
      const match = matchPoppit(item, posts);
      // The Poppit post may have been deleted since: keep the campaign it was already linked to.
      const prev = known.get(id);
      // One snapshot per sync, at most one an hour.
      const past = history.get(id) ?? [];
      const point = { at: now, views: viewsOf(item.metrics), engagement: engagementOf(item.metrics) };
      const nextHistory = past.length && now - past[past.length - 1].at < 3_600_000 ? [...past.slice(0, -1), point] : [...past, point];
      batch.set(recordsRef(uid).doc(id), {
        externalId: item.externalId,
        state: 'published',
        platform: item.platform,
        accountId: item.accountId,
        accountName: item.accountName,
        text: item.text.slice(0, 600),
        mediaUrl: item.mediaUrl,
        postUrl: item.postUrl,
        postTime: Timestamp.fromMillis(item.postTime),
        error: null,
        metrics: item.metrics,
        metricsAt: Timestamp.fromMillis(now),
        history: nextHistory.slice(-30),
        poppitPostId: match?.id ?? prev?.poppitPostId ?? null,
        campaignId: match?.campaignId ?? prev?.campaignId ?? null,
        aiMade: match ? match.source === 'ai' : (prev?.aiMade ?? false),
        syncedAt: Timestamp.fromMillis(now),
        // It's on the platform, so not deleted (a post can come back, e.g. un-archived).
        removedAt: null,
      });
      await commitIfFull();
    }

    // Deleted on the platform: a post we had that a COMPLETE list no longer has. Its last numbers
    // stay (they were real); it's marked so the page and the Analytics Agent can say so.
    for (const r of existing) {
      if (r.state !== 'published' || r.removedAt || seen.has(r.id) || r.postTime < since) continue;
      if (!source.complete.includes(r.platform as (typeof source.complete)[number])) continue;
      batch.update(recordsRef(uid).doc(r.id), { removedAt: Timestamp.fromMillis(now) });
      await commitIfFull();
    }

    // Accounts Poppit couldn't publish to.
    for (const p of posts) {
      if (p.at === null || p.at < since) continue;
      for (const d of p.deliveries.filter((x) => x.status === 'failed')) {
        batch.set(recordsRef(uid).doc(docId('failed', d.platform, `${p.id}-${d.accountId}`)), {
          externalId: p.id,
          state: 'failed',
          platform: d.platform,
          accountId: d.accountId,
          accountName: d.label || null,
          text: [p.title, p.text].filter(Boolean).join('\n\n').slice(0, 600),
          mediaUrl: p.media,
          postUrl: null,
          postTime: Timestamp.fromMillis(p.at),
          error: d.error ?? p.error ?? 'Publishing failed.',
          metrics: null,
          metricsAt: null,
          history: [],
          poppitPostId: p.id,
          campaignId: p.campaignId,
          aiMade: p.source === 'ai',
          syncedAt: Timestamp.fromMillis(now),
        });
        await commitIfFull();
      }
    }

    const partial = source.errors.length ? source.errors.join(' · ').slice(0, 300) : null;
    batch.set(stateRef(uid), { syncedAt: Timestamp.fromMillis(now), error: partial, windowDays: days });
    await batch.commit();
    return { ok: true, synced: source.posts.length };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : 'Sync failed.';
    await stateRef(uid).set({ error: message, errorAt: Timestamp.now() }, { merge: true });
    return { ok: false, error: message };
  }
}

/** Users with YouTube or Instagram connected (for the background sync). */
export async function listConnectedUids(limit = 500): Promise<string[]> {
  const snap = await db().collectionGroup('social').limit(limit * 3).get();
  const uids = snap.docs.filter((d) => (d.id === 'youtube' || d.id === 'instagram') && d.get('tokenCiphertext')).map((d) => d.ref.parent.parent!.id);
  return [...new Set(uids)].slice(0, limit);
}
