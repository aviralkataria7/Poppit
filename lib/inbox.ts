import 'server-only';
import { GRAPH, appSecretProof } from '@/lib/social/oauth';
import { directToken, listDirectAccounts } from '@/lib/social/store';

// The inbox: comments on the user's posts and Instagram direct messages, read and answered through
// each platform's own API with the accounts connected in Settings → Integrations. Nothing is stored
// here: every view reads the platforms live.
//
//   Instagram  /{ig-user}/media → /{media}/comments (+ replies); reply: POST /{comment}/replies
//              DMs: /{ig-user}/conversations, /{conversation}?fields=messages; send: POST /{ig-user}/messages
//   YouTube    commentThreads (allThreadsRelatedToChannelId); reply: comments.insert

export type InboxComment = {
  id: string;
  text: string;
  status: string | null;
  isAuthor: boolean;
  author: string | null;
  platform: string;
  postId: string | null;
  parentCommentId: string | null;
  createdAt: number;
  error: string | null;
  /** The post it is on. */
  post: { text: string; url: string | null; image: string | null } | null;
};

export type InboxConversation = { id: string; platform: string; participants: string[]; updatedAt: number };
export type InboxMessage = { id: string; conversationId: string | null; direction: 'incoming' | 'outgoing'; text: string; status: string | null; senderId: string | null; recipientId: string | null; createdAt: number };

export class InboxNotConnected extends Error {}
/** A problem the user can fix (shown as is). */
export class InboxError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const time = (v: unknown) => (typeof v === 'string' ? Date.parse(v) || 0 : 0);

async function requireAccounts(uid: string) {
  const accounts = await listDirectAccounts(uid);
  if (!accounts.length) throw new InboxNotConnected('Connect YouTube or Instagram in Settings → Integrations to see comments and messages.');
  return accounts;
}

// ---- Instagram -----------------------------------------------------------------------------------

async function instagram(uid: string) {
  const { token, externalId: igId } = await directToken(uid, 'instagram');
  const q = (params: Record<string, string> = {}) => new URLSearchParams({ ...params, access_token: token.accessToken, appsecret_proof: appSecretProof(token.accessToken) });
  const call = async <T,>(path: string, params: Record<string, string> = {}, init?: RequestInit): Promise<T> => {
    const res = await fetch(`${GRAPH}/${path}?${q(params)}`, { ...init, signal: AbortSignal.timeout(20_000) });
    const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
    if (!res.ok || body.error) {
      const msg = body.error?.message ?? `Instagram returned ${res.status}`;
      if (/disabled access to Instagram Direct Messaging/i.test(msg)) {
        throw new InboxError('Instagram messages are switched off for apps. In the Instagram app: Settings → Messages and story replies → Message controls → Connected tools → turn on “Allow access to messages”.', 409);
      }
      throw new InboxError(`Instagram: ${msg}`, 502);
    }
    return body;
  };
  return { igId, call };
}

type IgComment = { id: string; text?: string; username?: string; timestamp?: string; replies?: { data?: IgComment[] } };

async function instagramComments(uid: string): Promise<InboxComment[]> {
  const { igId, call } = await instagram(uid);
  const me = await call<{ username?: string }>(igId, { fields: 'username' }).catch(() => ({ username: undefined }));
  const media = await call<{ data?: { id: string; caption?: string; permalink?: string; media_url?: string; thumbnail_url?: string; media_type?: string; comments_count?: number }[] }>(`${igId}/media`, {
    fields: 'id,caption,permalink,media_url,thumbnail_url,media_type,comments_count',
    limit: '25',
  });
  const withComments = (media.data ?? []).filter((x) => (x.comments_count ?? 0) > 0).slice(0, 15);
  // All posts' comments at once (one request each).
  const lists = await Promise.all(
    withComments.map((m) => call<{ data?: IgComment[] }>(`${m.id}/comments`, { fields: 'id,text,username,timestamp,replies{id,text,username,timestamp}', limit: '50' }).catch(() => ({ data: [] as IgComment[] }))),
  );
  const out: InboxComment[] = [];
  for (const [i, m] of withComments.entries()) {
    const post = { text: m.caption ?? '', url: m.permalink ?? null, image: (m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url) ?? null };
    const comments = lists[i];
    const toComment = (c: IgComment, parent: string | null): InboxComment => ({
      id: c.id,
      text: c.text ?? '',
      status: null,
      isAuthor: !!me.username && c.username === me.username,
      author: c.username ? `@${c.username}` : null,
      platform: 'instagram',
      postId: m.id,
      parentCommentId: parent,
      createdAt: time(c.timestamp),
      error: null,
      post,
    });
    for (const c of comments.data ?? []) {
      out.push(toComment(c, null));
      for (const r of c.replies?.data ?? []) out.push(toComment(r, c.id));
    }
  }
  return out;
}

// ---- YouTube -------------------------------------------------------------------------------------

const YT = 'https://www.googleapis.com/youtube/v3';

async function youtubeCall<T>(uid: string, path: string, init?: RequestInit): Promise<T> {
  const { token } = await directToken(uid, 'youtube');
  const res = await fetch(`${YT}/${path}`, { ...init, headers: { Authorization: `Bearer ${token.accessToken}`, 'Content-Type': 'application/json', ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(20_000) });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok || body.error) {
    const msg = body.error?.message ?? `YouTube returned ${res.status}`;
    if (/insufficient authentication scopes/i.test(msg)) throw new InboxError('YouTube needs one more permission for comments. In Settings → Integrations, disconnect YouTube and connect it again.', 409);
    throw new InboxError(`YouTube: ${msg}`, 502);
  }
  return body;
}

type YtComment = { id: string; snippet?: { textOriginal?: string; textDisplay?: string; authorDisplayName?: string; authorChannelId?: { value?: string }; publishedAt?: string; videoId?: string } };

async function youtubeComments(uid: string): Promise<InboxComment[]> {
  const ch = await youtubeCall<{ items?: { id: string }[] }>(uid, 'channels?part=id&mine=true');
  const channelId = ch.items?.[0]?.id;
  if (!channelId) return [];
  const threads = await youtubeCall<{ items?: { id: string; snippet?: { videoId?: string; topLevelComment?: YtComment }; replies?: { comments?: YtComment[] } }[] }>(
    uid,
    `commentThreads?part=snippet,replies&maxResults=50&order=time&allThreadsRelatedToChannelId=${channelId}`,
  );
  const videoIds = [...new Set((threads.items ?? []).map((t) => t.snippet?.videoId).filter((x): x is string => !!x))];
  const videos = new Map<string, InboxComment['post']>();
  if (videoIds.length) {
    const v = await youtubeCall<{ items?: { id: string; snippet?: { title?: string; thumbnails?: Record<string, { url?: string }> } }[] }>(uid, `videos?part=snippet&id=${videoIds.slice(0, 50).join(',')}`).catch(() => ({ items: [] }));
    for (const it of v.items ?? []) videos.set(it.id, { text: it.snippet?.title ?? '', url: `https://www.youtube.com/watch?v=${it.id}`, image: it.snippet?.thumbnails?.medium?.url ?? it.snippet?.thumbnails?.default?.url ?? null });
  }
  const toComment = (c: YtComment, videoId: string | null, parent: string | null): InboxComment => ({
    id: c.id,
    text: c.snippet?.textOriginal ?? c.snippet?.textDisplay ?? '',
    status: null,
    isAuthor: c.snippet?.authorChannelId?.value === channelId,
    author: c.snippet?.authorDisplayName ?? null,
    platform: 'youtube',
    postId: videoId,
    parentCommentId: parent,
    createdAt: time(c.snippet?.publishedAt),
    error: null,
    post: videoId ? (videos.get(videoId) ?? null) : null,
  });
  const out: InboxComment[] = [];
  for (const t of threads.items ?? []) {
    const top = t.snippet?.topLevelComment;
    if (!top) continue;
    const videoId = t.snippet?.videoId ?? null;
    out.push(toComment(top, videoId, null));
    for (const r of t.replies?.comments ?? []) out.push(toComment(r, videoId, top.id));
  }
  return out;
}

// ---- Public API ----------------------------------------------------------------------------------

/** Recent comments on the user's posts (newest first). A platform that fails is skipped. */
export async function listComments(uid: string): Promise<{ comments: InboxComment[]; problems: string[] }> {
  const accounts = await requireAccounts(uid);
  const problems: string[] = [];
  const results = await Promise.all(
    accounts.map((a) =>
      (a.platform === 'instagram' ? instagramComments(uid) : youtubeComments(uid)).catch((e) => {
        problems.push(e instanceof Error ? e.message : `${a.platform} failed`);
        return [] as InboxComment[];
      }),
    ),
  );
  return { comments: results.flat().sort((a, b) => b.createdAt - a.createdAt), problems };
}

/** Replies to a top-level comment. */
export async function replyToComment(uid: string, input: { platform: 'instagram' | 'youtube'; parentCommentId: string; text: string }): Promise<void> {
  await requireAccounts(uid);
  if (input.platform === 'instagram') {
    const { call } = await instagram(uid);
    await call(`${input.parentCommentId}/replies`, { message: input.text }, { method: 'POST' });
    return;
  }
  await youtubeCall(uid, 'comments?part=snippet', { method: 'POST', body: JSON.stringify({ snippet: { parentId: input.parentCommentId, textOriginal: input.text } }) });
}

/** Instagram DM conversations (newest first). */
export async function listConversations(uid: string): Promise<InboxConversation[]> {
  const accounts = await requireAccounts(uid);
  if (!accounts.some((a) => a.platform === 'instagram')) return [];
  const { igId, call } = await instagram(uid);
  const me = await call<{ username?: string }>(igId, { fields: 'username' }).catch(() => ({ username: undefined }));
  const res = await call<{ data?: { id: string; updated_time?: string; participants?: { data?: { id?: string; username?: string }[] } }[] }>(`${igId}/conversations`, {
    platform: 'instagram',
    fields: 'id,updated_time,participants',
    limit: '50',
  });
  return (res.data ?? []).map((c) => ({
    id: c.id,
    platform: 'instagram',
    participants: (c.participants?.data ?? []).filter((p) => p.username !== me.username && p.id !== igId).map((p) => (p.username ? `@${p.username}` : (p.id ?? ''))).filter(Boolean),
    updatedAt: time(c.updated_time),
  }));
}

export async function listMessages(uid: string, conversationId: string): Promise<InboxMessage[]> {
  await requireAccounts(uid);
  const { igId, call } = await instagram(uid);
  const res = await call<{ messages?: { data?: { id: string; message?: string; created_time?: string; from?: { id?: string }; to?: { data?: { id?: string }[] } }[] } }>(conversationId, {
    fields: 'messages.limit(50){id,message,created_time,from,to}',
  });
  return (res.messages?.data ?? [])
    .map((m) => ({
      id: m.id,
      conversationId,
      direction: (m.from?.id === igId ? 'outgoing' : 'incoming') as 'incoming' | 'outgoing',
      text: m.message ?? '',
      status: null,
      senderId: m.from?.id ?? null,
      recipientId: m.to?.data?.[0]?.id ?? null,
      createdAt: time(m.created_time),
    }))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** Replies in a conversation, to the person who last wrote (Instagram allows this within 24 hours). */
export async function replyInConversation(uid: string, input: { conversationId: string; text: string }): Promise<void> {
  const messages = await listMessages(uid, input.conversationId);
  const lastIncoming = [...messages].reverse().find((m) => m.direction === 'incoming' && m.senderId);
  if (!lastIncoming) throw new InboxError('You can only reply after they have written to you.');
  const { igId, call } = await instagram(uid);
  await call(`${igId}/messages`, {}, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recipient: { id: lastIncoming.senderId }, message: { text: input.text } }) });
}
