import { getCurrentUser } from '@/lib/session';
import { appBaseUrl } from '@/lib/social/oauth';
import { createState } from '@/lib/social/state';
import { driveAuthorizeUrl, driveConfigured } from '@/lib/drive/auth';

// GET /api/drive/connect — sends the user to Google to let Poppit use the Drive files they pick.

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  const app = appBaseUrl(origin);
  const user = await getCurrentUser();
  if (!user) return Response.redirect(`${app}/sign-in`, 302);
  if (!driveConfigured()) return Response.redirect(`${app}/dashboard/settings/integrations?error=drive-not-configured`, 302);
  return Response.redirect(driveAuthorizeUrl(origin, createState(user.uid, 'google_drive')), 302);
}
