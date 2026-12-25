import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { countUnreadNotifications, listNotifications, markRead } from '@/lib/notifications';

// GET  /api/notifications                 the latest notifications and the unread count
// GET  /api/notifications?count=1         just the unread count
// POST /api/notifications { ids | all }   mark as read

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  // ?count=1: only the unread count (one read), for the bell's background polling.
  if (new URL(request.url).searchParams.get('count') === '1') {
    return Response.json({ unread: await countUnreadNotifications(user.uid) }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return Response.json(await listNotifications(user.uid), { headers: { 'Cache-Control': 'no-store' } });
}

const schema = z.union([z.object({ all: z.literal(true) }), z.object({ ids: z.array(z.string().regex(/^[A-Za-z0-9]{1,64}$/)).min(1).max(100) })]);

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid request.' }, { status: 400 });
  await markRead(user.uid, 'all' in parsed.data ? 'all' : parsed.data.ids);
  return Response.json({ ok: true });
}
