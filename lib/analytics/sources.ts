import 'server-only';
import { GRAPH, appSecretProof } from '@/lib/social/oauth';
import { directToken, listDirectAccounts } from '@/lib/social/store';
import type { PostPlatform } from '@/lib/posts/types';
import type { Metrics } from './types';

// Published posts and their numbers, straight from the user's connected accounts:
//
//   YouTube    the channel's uploads playlist → videos.list (views, likes, comments)
//   Instagram  /{ig-user}/media (likes, comments) → /{media}/insights (reach, saves, shares, views)
//
// Only real numbers: anything a platform doesn't report stays null.

/** One platform's posts, and whether the list is complete for the window (safe to infer deletions). */
type PlatformPosts = { posts: SourcePost[]; complete: boolean };

export type SourcePost = {
  platform: PostPlatform;
  /** The platform's id for the post (YouTube video id, Instagram media id). */
  externalId: string;
  accountId: string;
  accountName: string;
  text: string;
  mediaUrl: string | null;
  postUrl: string | null;
  postTime: number;
  metrics: Metrics;
};

const EMPTY: Metrics = { views: null, likes: null, comments: null, shares: null, saves: null, reach: null, impressions: null };
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

async function getJson<T>(url: string, init: RequestInit, what: string): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok || body.error) throw new Error(`${what}: ${body.error?.message ?? res.status}`);
  return body;
}

async function youtubePosts(uid: string, since: number, accountName: string): Promise<PlatformPosts> {
  const { token } = await directToken(uid, 'youtube');
  const auth = { headers: { Authorization: `Bearer ${token.accessToken}` } };
  const API = 'https://www.googleapis.com/youtube/v3';
  const ch = await getJson<{ items?: { contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] }>(`${API}/channels?part=contentDetails&mine=true`, auth, 'YouTube channel');
  const uploads = ch.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) return { posts: [], complete: true };

  // Newest first; stop at the first page that goes past the window.
  const ids: string[] = [];
  let pageToken = '';
  // Complete = every upload in the window was listed (not stopped by the page limit).
  let complete = false;
  for (let page = 0; page < 6; page++) {
    const list = await getJson<{ nextPageToken?: string; items?: { contentDetails?: { videoId?: string; videoPublishedAt?: string } }[] }>(
      `${API}/playlistItems?part=contentDetails&maxResults=50&playlistId=${uploads}${pageToken ? `&pageToken=${pageToken}` : ''}`,
      auth,
      'YouTube uploads',
    );
    let older = false;
    for (const it of list.items ?? []) {
      const at = Date.parse(it.contentDetails?.videoPublishedAt ?? '');
      if (at && at < since) older = true;
      else if (it.contentDetails?.videoId) ids.push(it.contentDetails.videoId);
    }
    if (older || !list.nextPageToken) {
      complete = true;
      break;
    }
    pageToken = list.nextPageToken;
  }

  const out: SourcePost[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const v = await getJson<{ items?: { id: string; snippet?: { title?: string; description?: string; publishedAt?: string; thumbnails?: Record<string, { url?: string }> }; statistics?: Record<string, string> }[] }>(
      `${API}/videos?part=snippet,statistics&id=${ids.slice(i, i + 50).join(',')}`,
      auth,
      'YouTube videos',
    );
    for (const it of v.items ?? []) {
      const s = it.statistics ?? {};
      const thumbs = it.snippet?.thumbnails ?? {};
      out.push({
        platform: 'youtube',
        externalId: it.id,
        accountId: 'direct:youtube',
        accountName,
        text: [it.snippet?.title, it.snippet?.description].filter(Boolean).join('\n\n'),
        mediaUrl: thumbs.high?.url ?? thumbs.medium?.url ?? thumbs.default?.url ?? null,
        postUrl: `https://www.youtube.com/watch?v=${it.id}`,
        postTime: Date.parse(it.snippet?.publishedAt ?? '') || Date.now(),
        metrics: { ...EMPTY, views: num(s.viewCount), likes: num(s.likeCount), comments: num(s.commentCount) },
      });
    }
  }
  return { posts: out, complete };
}

type IgMedia = { id: string; caption?: string; media_type?: string; media_url?: string; thumbnail_url?: string; permalink?: string; timestamp?: string; like_count?: number; comments_count?: number };

async function instagramPosts(uid: string, since: number, accountName: string): Promise<PlatformPosts> {
  const { token, externalId: igId } = await directToken(uid, 'instagram');
  const q = (params: Record<string, string>) => new URLSearchParams({ ...params, access_token: token.accessToken, appsecret_proof: appSecretProof(token.accessToken) });

  const media: IgMedia[] = [];
  let url = `${GRAPH}/${igId}/media?${q({ fields: 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count', limit: '50' })}`;
  let complete = false;
  for (let page = 0; page < 6 && url; page++) {
    const res = await getJson<{ data?: IgMedia[]; paging?: { next?: string } }>(url, {}, 'Instagram media');
    let older = false;
    for (const m of res.data ?? []) {
      if (Date.parse(m.timestamp ?? '') < since) older = true;
      else media.push(m);
    }
    url = older ? '' : (res.paging?.next ?? '');
    if (!url) complete = true;
  }

  // Insights per post. Metric names vary by media type and API version, so ask for the common set
  // and fall back to the basics when Instagram refuses one.
  const insights = async (id: string): Promise<Partial<Metrics>> => {
    for (const metric of ['reach,saved,shares,views', 'reach,saved,shares', 'reach']) {
      try {
        const r = await getJson<{ data?: { name: string; values?: { value?: number }[]; total_value?: { value?: number } }[] }>(`${GRAPH}/${id}/insights?${q({ metric })}`, {}, 'Instagram insights');
        const v = (name: string) => {
          const row = r.data?.find((d) => d.name === name);
          return row ? num(row.total_value?.value ?? row.values?.[0]?.value) : null;
        };
        return { reach: v('reach'), saves: v('saved'), shares: v('shares'), views: v('views') };
      } catch {
        // try the smaller set
      }
    }
    return {};
  };

  // Insights for all posts at once (a few requests each).
  const extras = await Promise.all(media.map((m) => insights(m.id)));
  const out: SourcePost[] = [];
  for (const [i, m] of media.entries()) {
    const extra = extras[i];
    out.push({
      platform: 'instagram',
      externalId: m.id,
      accountId: 'direct:instagram',
      accountName,
      text: m.caption ?? '',
      mediaUrl: (m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url) ?? m.thumbnail_url ?? null,
      postUrl: m.permalink ?? null,
      postTime: Date.parse(m.timestamp ?? '') || Date.now(),
      metrics: { ...EMPTY, ...extra, likes: num(m.like_count), comments: num(m.comments_count) },
    });
  }
  return { posts: out, complete };
}

/** Posts published since `since` on every connected account, with their numbers. */
/**
 * Posts published since `since` on every connected account, with their numbers. `complete` lists
 * the platforms whose list loaded fully: only for those can a missing post be taken as deleted.
 */
export async function fetchPublishedPosts(uid: string, since: number): Promise<{ posts: SourcePost[]; errors: string[]; connected: boolean; complete: PostPlatform[] }> {
  const accounts = await listDirectAccounts(uid);
  const errors: string[] = [];
  const complete: PostPlatform[] = [];
  const results = await Promise.all(
    accounts.map(async (a) => {
      try {
        const r = a.platform === 'youtube' ? await youtubePosts(uid, since, a.label) : await instagramPosts(uid, since, a.label);
        if (r.complete) complete.push(a.platform);
        return r.posts;
      } catch (e) {
        errors.push(`${a.platform === 'youtube' ? 'YouTube' : 'Instagram'}: ${e instanceof Error ? e.message : 'failed'}`);
        return [] as SourcePost[];
      }
    }),
  );
  return { posts: results.flat(), errors, connected: accounts.length > 0, complete };
}
