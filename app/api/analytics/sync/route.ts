import { getCurrentUser } from '@/lib/session';
import { syncAnalytics } from '@/lib/analytics/store';

// POST /api/analytics/sync { force?: boolean } — reads the last 90 days of posts, with their
// numbers, from the user's connected YouTube and Instagram accounts into the database.

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const result = await syncAnalytics(user.uid, { force: body?.force === true });
  return result.ok ? Response.json(result) : Response.json({ error: result.error }, { status: 502 });
}
