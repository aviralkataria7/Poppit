import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { InboxError, InboxNotConnected, listComments, replyToComment } from '@/lib/inbox';

// GET  /api/inbox/comments                                   comments on your posts (live from YouTube and Instagram)
// POST /api/inbox/comments { platform, parentCommentId, text }   reply to a comment

export const runtime = 'nodejs';
export const maxDuration = 60;

const fail = (error: unknown) =>
  error instanceof InboxNotConnected
    ? Response.json({ error: error.message, notConnected: true }, { status: 409 })
    : Response.json({ error: error instanceof Error ? error.message : 'The platform couldn’t be reached.' }, { status: error instanceof InboxError ? error.status : 502 });

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  try {
    return Response.json(await listComments(user.uid), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return fail(error);
  }
}

const schema = z.object({ platform: z.enum(['instagram', 'youtube']), parentCommentId: z.string().min(1).max(200), text: z.string().trim().min(1).max(2200) });

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Write a reply (up to 2,200 characters).' }, { status: 400 });
  try {
    await replyToComment(user.uid, parsed.data);
    return Response.json({ ok: true, message: 'Reply posted.' });
  } catch (error) {
    return fail(error);
  }
}
