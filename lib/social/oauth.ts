import 'server-only';
import { createHmac } from 'node:crypto';

// Signing in to each platform with its own developer app (OAuth 2.0), so Poppit can publish
// through the platform's API directly. One app per platform, set up once by
// you (the owner of Poppit); each user then connects their own account with a button.
//
//   YouTube    Google Cloud OAuth client + YouTube Data API v3    GOOGLE_OAUTH_CLIENT_ID / _SECRET
//   Instagram  Meta app, Instagram API with Unified login (Facebook Login for Business)
//              META_APP_ID / META_APP_SECRET / INSTAGRAM_LOGIN_CONFIG_ID
//
// Redirect URI to register in each app: <NEXT_PUBLIC_APP_URL>/api/social/<platform>/callback

export const DIRECT_PLATFORMS = ['youtube', 'instagram'] as const;
export type DirectPlatform = (typeof DIRECT_PLATFORMS)[number];
export const isDirectPlatform = (p: string): p is DirectPlatform => (DIRECT_PLATFORMS as readonly string[]).includes(p);

export type Token = { accessToken: string; refreshToken: string | null; expiresAt: number | null };

type Config = { clientId?: string; clientSecret?: string; authUrl: string; scopes: string[]; scopeSeparator: string; extraAuthParams?: Record<string, string>; required?: (string | undefined)[] };

export const GRAPH = 'https://graph.facebook.com/v21.0';

const CONFIG: Record<DirectPlatform, () => Config> = {
  youtube: () => ({
    clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    // upload: publish videos · readonly: channel and stats · force-ssl: read and reply to comments
    scopes: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/youtube.force-ssl'],
    scopeSeparator: ' ',
    // Offline access + consent so Google returns a refresh token.
    extraAuthParams: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' },
  }),
  // Meta's newer apps use "Unified login": Facebook Login for Business with a configuration
  // (config_id) that sets the permissions and lets the user pick the Instagram account to share.
  instagram: () => ({
    clientId: process.env.META_APP_ID,
    clientSecret: process.env.META_APP_SECRET,
    authUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
    scopes: [],
    scopeSeparator: ',',
    extraAuthParams: { config_id: process.env.INSTAGRAM_LOGIN_CONFIG_ID ?? '', override_default_response_type: 'true' },
    required: [process.env.INSTAGRAM_LOGIN_CONFIG_ID],
  }),
};

export const directConfigured = (p: DirectPlatform) => {
  const c = CONFIG[p]();
  return Boolean(c.clientId && c.clientSecret && (c.required ?? []).every(Boolean));
};

/** Where the app lives (links back after connecting). */
export const appBaseUrl = (origin: string) => (process.env.NEXT_PUBLIC_APP_URL || origin).replace(/\/+$/, '');

/**
 * Where the platform sends the user back. Instagram only accepts https, so in local development
 * INSTAGRAM_REDIRECT_BASE_URL can point at an https tunnel (e.g. ngrok) to this app.
 */
export const redirectUri = (origin: string, p: DirectPlatform) => {
  const base = (p === 'instagram' && process.env.INSTAGRAM_REDIRECT_BASE_URL) || appBaseUrl(origin);
  return `${base.replace(/\/+$/, '')}/api/social/${p}/callback`;
};

/** The platform's sign-in page for this user. */
export function authorizeUrl(p: DirectPlatform, origin: string, state: string): string {
  const c = CONFIG[p]();
  if (!c.clientId) throw new Error(`${p} isn’t set up yet: add its app keys to the server environment.`);
  const url = new URL(c.authUrl);
  url.searchParams.set('client_id', c.clientId);
  url.searchParams.set('redirect_uri', redirectUri(origin, p));
  url.searchParams.set('response_type', 'code');
  if (c.scopes.length) url.searchParams.set('scope', c.scopes.join(c.scopeSeparator));
  url.searchParams.set('state', state);
  for (const [k, v] of Object.entries(c.extraAuthParams ?? {})) url.searchParams.set(k, v);
  return url.toString();
}

async function json<T>(res: Response, what: string): Promise<T> {
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text);
  } catch {}
  if (!res.ok || body.error) {
    const err = body.error as { message?: string } | string | undefined;
    const msg = (typeof err === 'object' ? err?.message : err) || (body.error_description as string) || (body.error_message as string) || text.slice(0, 200);
    throw new Error(`${what} failed (${res.status}): ${msg}`);
  }
  return body as T;
}

const form = (data: Record<string, string>) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data), signal: AbortSignal.timeout(20_000) });

/** Exchanges the sign-in code for tokens. */
export async function exchangeCode(p: DirectPlatform, code: string, origin: string): Promise<Token & { userId?: string }> {
  const c = CONFIG[p]();
  const redirect = redirectUri(origin, p);
  const now = Date.now();
  if (p === 'youtube') {
    const t = await json<{ access_token: string; refresh_token?: string; expires_in: number }>(
      await fetch('https://oauth2.googleapis.com/token', form({ code, client_id: c.clientId!, client_secret: c.clientSecret!, redirect_uri: redirect, grant_type: 'authorization_code' })),
      'Google sign-in',
    );
    return { accessToken: t.access_token, refreshToken: t.refresh_token ?? null, expiresAt: now + t.expires_in * 1000 };
  }
  // Instagram (Facebook Login for Business): the code gives a business integration system-user
  // token (never expires) or, for a user-token configuration, a short-lived user token that is
  // swapped for a 60-day one.
  const t = await json<{ access_token: string; expires_in?: number }>(
    await fetch(`${GRAPH}/oauth/access_token?${new URLSearchParams({ client_id: c.clientId!, client_secret: c.clientSecret!, redirect_uri: redirect, code })}`, { signal: AbortSignal.timeout(20_000) }),
    'Instagram sign-in',
  );
  if (!t.expires_in) return { accessToken: t.access_token, refreshToken: null, expiresAt: null };
  return extendMetaToken(t.access_token, c);
}

/** A fresh access token (refreshing it a few minutes before it expires). */
export async function refreshToken(p: DirectPlatform, token: Token): Promise<Token> {
  if (p === 'instagram') {
    // System-user tokens never expire; 60-day user tokens are extended in their last week.
    if (!token.expiresAt || token.expiresAt - Date.now() > 7 * 86_400_000) return token;
  } else if (token.expiresAt && token.expiresAt - Date.now() > 5 * 60_000) return token;
  const c = CONFIG[p]();
  const now = Date.now();
  if (p === 'youtube') {
    if (!token.refreshToken) throw new Error('YouTube needs to be connected again.');
    const t = await json<{ access_token: string; expires_in: number }>(
      await fetch('https://oauth2.googleapis.com/token', form({ client_id: c.clientId!, client_secret: c.clientSecret!, refresh_token: token.refreshToken, grant_type: 'refresh_token' })),
      'Google token refresh',
    );
    return { ...token, accessToken: t.access_token, expiresAt: now + t.expires_in * 1000 };
  }
  // Instagram: system-user tokens never expire; a 60-day user token is extended while it's valid.
  return extendMetaToken(token.accessToken, c).catch(() => {
    throw new Error('Instagram needs to be connected again (its access expired).');
  });
}

/** The connected account's name and id on the platform. */
export async function fetchProfile(p: DirectPlatform, token: Token & { userId?: string }): Promise<{ externalId: string; label: string }> {
  const auth = { headers: { Authorization: `Bearer ${token.accessToken}` }, signal: AbortSignal.timeout(20_000) };
  if (p === 'youtube') {
    const d = await json<{ items?: { id: string; snippet?: { title?: string; customUrl?: string } }[] }>(await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', auth), 'YouTube channel');
    const ch = d.items?.[0];
    if (!ch) throw new Error('This Google account has no YouTube channel.');
    return { externalId: ch.id, label: ch.snippet?.customUrl || ch.snippet?.title || 'YouTube channel' };
  }
  // Instagram: the account the user chose when allowing Poppit (from the token's granted assets),
  // else the Instagram account linked to one of their Facebook Pages.
  const c = CONFIG.instagram();
  const debug = await json<{ data?: { type?: string; scopes?: string[]; granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(
    await fetch(`${GRAPH}/debug_token?${new URLSearchParams({ input_token: token.accessToken, access_token: `${c.clientId}|${c.clientSecret}` })}`, { signal: AbortSignal.timeout(20_000) }),
    'Instagram permissions',
  );
  const granular = debug.data?.granular_scopes ?? [];
  const get = <T,>(path: string, params: Record<string, string> = {}) =>
    fetch(`${GRAPH}/${path}?${new URLSearchParams({ ...params, access_token: token.accessToken, appsecret_proof: appSecretProof(token.accessToken) })}`, { signal: AbortSignal.timeout(20_000) })
      .then((r) => r.json() as Promise<T & { error?: { message?: string } }>)
      .catch((e) => ({ error: { message: String(e) } }) as T & { error?: { message?: string } });
  const notes: string[] = [];

  // 1. System-user tokens (Unified login): the Instagram accounts assigned to the system user.
  const assigned = await get<{ data?: { id: string }[] }>('me/assigned_instagram_accounts', { fields: 'id' });
  if (assigned.error) notes.push(`assigned_instagram_accounts: ${assigned.error.message}`);
  // 2. The Instagram account granted to an Instagram permission.
  let igId = assigned.data?.[0]?.id ?? ['instagram_content_publish', 'instagram_basic', ...granular.map((g) => g.scope).filter((n) => n.startsWith('instagram_'))]
    .map((n) => granular.find((g) => g.scope === n)?.target_ids?.[0])
    .find(Boolean);
  // 3. The Instagram account linked to a granted Facebook Page.
  if (!igId) {
    const pageIds = [...new Set(granular.filter((g) => g.scope.startsWith('pages_')).flatMap((g) => g.target_ids ?? []))];
    for (const id of pageIds) {
      const page = await get<{ instagram_business_account?: { id: string } }>(id, { fields: 'instagram_business_account' });
      if (page.error) notes.push(`page ${id}: ${page.error.message}`);
      igId = page.instagram_business_account?.id;
      if (igId) break;
    }
  }
  // 4. The user's Pages.
  if (!igId) {
    const pages = await get<{ data?: { instagram_business_account?: { id: string } }[] }>('me/accounts', { fields: 'instagram_business_account' });
    if (pages.error) notes.push(`me/accounts: ${pages.error.message}`);
    else notes.push(`me/accounts: ${pages.data?.length ?? 0} page(s)`);
    igId = pages.data?.find((p) => p.instagram_business_account)?.instagram_business_account?.id;
  }
  // 5. Instagram accounts of the business that authorised (needs business_management).
  if (!igId) {
    const me = await get<{ client_business_id?: string }>('me', { fields: 'client_business_id' });
    if (me.client_business_id) {
      for (const edge of ['owned_instagram_accounts', 'instagram_accounts']) {
        const list = await get<{ data?: { id: string }[] }>(`${me.client_business_id}/${edge}`, { fields: 'id' });
        if (list.error) notes.push(`${edge}: ${list.error.message}`);
        igId = list.data?.[0]?.id;
        if (igId) break;
      }
    } else if (me.error) notes.push(`me: ${me.error.message}`);
  }
  if (!igId) {
    const granted = granular.map((g) => `${g.scope}(${g.target_ids?.length ?? 'all'})`).join(', ') || (debug.data?.scopes ?? []).join(', ') || 'none';
    console.error('Instagram account not found.', { tokenType: debug.data?.type, granted, notes });
    throw new Error('We couldn’t find your Instagram account. Make sure it’s a Business or Creator account and that you picked it when allowing Poppit, then connect again.');
  }
  const ig = await json<{ id: string; username?: string }>(
    await fetch(`${GRAPH}/${igId}?${new URLSearchParams({ fields: 'username', access_token: token.accessToken, appsecret_proof: appSecretProof(token.accessToken) })}`, { signal: AbortSignal.timeout(20_000) }),
    'Instagram profile',
  );
  return { externalId: ig.id, label: ig.username ? `@${ig.username}` : 'Instagram account' };
}

/** Proves the call comes from this app's server (Meta's "Require app secret" setting). */
export function appSecretProof(accessToken: string) {
  return createHmac('sha256', process.env.META_APP_SECRET ?? '').update(accessToken).digest('hex');
}

/** Swaps a Meta user token for a long-lived (60-day) one. */
async function extendMetaToken(accessToken: string, c: Config): Promise<Token> {
  const t = await json<{ access_token: string; expires_in?: number }>(
    await fetch(`${GRAPH}/oauth/access_token?${new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: c.clientId!, client_secret: c.clientSecret!, fb_exchange_token: accessToken })}`, { signal: AbortSignal.timeout(20_000) }),
    'Instagram long-lived token',
  );
  return { accessToken: t.access_token, refreshToken: null, expiresAt: t.expires_in ? Date.now() + t.expires_in * 1000 : null };
}
