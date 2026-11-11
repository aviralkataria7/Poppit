import { getCurrentUser } from '@/lib/session';
import { appBaseUrl, authorizeUrl, directConfigured, isDirectPlatform } from '@/lib/social/oauth';
import { createState } from '@/lib/social/state';

// GET /api/social/:platform/connect — sends the user to YouTube / Instagram to sign in and allow
// Poppit to post. The state is signed and expires in 10 minutes (lib/social/state.ts), so a forged
// callback can't attach an account to someone else.

export const runtime = 'nodejs';

export async function GET(request: Request, ctx: RouteContext<'/api/social/[platform]/connect'>) {
  const origin = new URL(request.url).origin;
  const app = appBaseUrl(origin);
  const user = await getCurrentUser();
  if (!user) return Response.redirect(`${app}/sign-in`, 302);
  const { platform } = await ctx.params;
  if (!isDirectPlatform(platform)) return Response.json({ error: 'Unknown platform.' }, { status: 404 });
  if (!directConfigured(platform)) return Response.redirect(`${app}/dashboard/settings/integrations?error=${platform}-not-configured`, 302);
  return Response.redirect(authorizeUrl(platform, origin, createState(user.uid, platform)), 302);
}
