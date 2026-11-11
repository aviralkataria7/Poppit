import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { InboxError, InboxNotConnected, listConversations, listMessages, replyInConversation } from '@/lib/inbox';

// GET  /api/inbox/messages                       Instagram DM conversations
// GET  /api/inbox/messages?conversationId=…      one conversation's messages
// POST /api/inbox/messages { conversationId, text }   reply

export const runtime = 'nodejs';
export const maxDuration = 60;

const fail = (error: unknown) =>
  error instanceof InboxNotConnected
    ? Response.json({ error: error.message, notConnected: true }, { status: 409 })
    : Response.json({ error: error instanceof Error ? error.message : 'Instagram couldn’t be reached.' }, { status: error instanceof InboxError ? error.status : 502 });

const idRe = /^[A-Za-z0-9_\-:.=]{1,200}$/;

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const conversationId = new URL(request.url).searchParams.get('conversationId');
  try {
    if (conversationId) {
      if (!idRe.test(conversationId)) return Response.json({ error: 'Invalid conversation.' }, { status: 400 });
      return Response.json({ messages: await listMessages(user.uid, conversationId) }, { headers: { 'Cache-Control': 'no-store' } });
    }
    return Response.json({ conversations: await listConversations(user.uid) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return fail(error);
  }
}

const schema = z.object({ conversationId: z.string().regex(idRe), text: z.string().trim().min(1).max(1000) });

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Write a message (up to 1,000 characters).' }, { status: 400 });
  try {
    await replyInConversation(user.uid, parsed.data);
    return Response.json({ ok: true, message: 'Message sent.' });
  } catch (error) {
    return fail(error);
  }
}
