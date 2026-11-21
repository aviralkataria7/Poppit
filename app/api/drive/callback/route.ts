import { getCurrentUser } from '@/lib/session';
import { appBaseUrl } from '@/lib/social/oauth';
import { readState } from '@/lib/social/state';
import { connectDrive } from '@/lib/drive/auth';

// GET /api/drive/callback?code&state — Google sends the user back here. Checks the signed state,
// saves the Drive connection (token encrypted) and returns to Settings → Integrations.

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const back = (q: string) => Response.redirect(`${appBaseUrl(url.origin)}/dashboard/settings/integrations?${q}`, 302);
  const uid = readState(url.searchParams.get('state'), 'google_drive');
  if (!uid) return back('error=drive-expired');
  const user = await getCurrentUser();
  if (user && user.uid !== uid) return back('error=drive-expired');
  const code = url.searchParams.get('code');
  if (url.searchParams.get('error') || !code) return back('error=drive-denied');
  try {
    await connectDrive(uid, code, url.origin);
    return back('connected=drive');
  } catch (error) {
    console.error('Connecting Google Drive failed:', error);
    return back(`error=drive-failed&detail=${encodeURIComponent(error instanceof Error ? error.message.slice(0, 300) : 'unknown')}`);
  }
}
