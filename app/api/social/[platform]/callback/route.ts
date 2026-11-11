import { getCurrentUser } from '@/lib/session';
import { appBaseUrl, exchangeCode, fetchProfile, isDirectPlatform } from '@/lib/social/oauth';
import { readState } from '@/lib/social/state';
import { saveDirectAccount, savePendingLogin } from '@/lib/social/store';

// GET /api/social/:platform/callback?code&state — the platform sends the user back here after they
// allowed Poppit. Checks the signed state, swaps the code for tokens, saves the account (tokens
// encrypted) and returns to Settings → Integrations.
//
// The callback can arrive on a different address than the app (Instagram's https tunnel in local
// development), where the user's session cookie isn't sent; the signed state says who started it.
// When the session is there, it must be the same user.

export const runtime = 'nodejs';

export async function GET(request: Request, ctx: RouteContext<'/api/social/[platform]/callback'>) {
  const url = new URL(request.url);
  const app = appBaseUrl(url.origin);
  const back = (q: string) => Response.redirect(`${app}/dashboard/settings/integrations?${q}`, 302);
  const { platform } = await ctx.params;
  if (!isDirectPlatform(platform)) return back('error=unknown-platform');

  const uid = readState(url.searchParams.get('state'), platform);
  if (!uid) return back(`error=${platform}-expired`);
  const user = await getCurrentUser();
  if (user && user.uid !== uid) return back(`error=${platform}-expired`);
  if (url.searchParams.get('error')) return back(`error=${platform}-denied`);
  const code = url.searchParams.get('code');
  if (!code) return back(`error=${platform}-denied`);

  let token: Awaited<ReturnType<typeof exchangeCode>> | null = null;
  try {
    token = await exchangeCode(platform, code, url.origin);
    const profile = await fetchProfile(platform, token);
    await saveDirectAccount(uid, platform, profile, { accessToken: token.accessToken, refreshToken: token.refreshToken, expiresAt: token.expiresAt });
    return back(`connected=${platform}`);
  } catch (error) {
    console.error(`Connecting ${platform} failed:`, error);
    // Signed in, but the account couldn't be identified: keep the login (encrypted) so the account
    // can be picked without signing in again.
    if (token && platform === 'instagram') await savePendingLogin(uid, platform, { accessToken: token.accessToken, refreshToken: token.refreshToken, expiresAt: token.expiresAt }).catch(() => {});
    return back(`error=${platform}-failed&detail=${encodeURIComponent(error instanceof Error ? error.message.slice(0, 480) : 'unknown')}`);
  }
}
