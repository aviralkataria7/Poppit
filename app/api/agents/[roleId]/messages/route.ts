import { getCurrentUser } from '@/lib/session';
import { isChatAgentId } from '@/lib/orchestration/types';
import { CHAT_PAGE_SIZE, listChatMessages } from '@/lib/agent-chats';
import { getActiveCampaign } from '@/lib/campaigns';

// GET /api/agents/:roleId/messages?before=<messageId> — the signed-in user's saved chat with one
// agent (a specialist or "master") in the active campaign, a page at a time. Without `before`, returns the latest
// messages; with it, the messages just older than that one. Messages come oldest first.

export const runtime = 'nodejs';

export async function GET(request: Request, ctx: RouteContext<'/api/agents/[roleId]/messages'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });

  const { roleId } = await ctx.params;
  if (!isChatAgentId(roleId)) return Response.json({ error: 'This agent is not available for chat.' }, { status: 404 });

  const before = new URL(request.url).searchParams.get('before') || undefined;
  if (before && !/^[A-Za-z0-9]{1,64}$/.test(before)) return Response.json({ error: 'Invalid cursor.' }, { status: 400 });

  try {
    const campaign = await getActiveCampaign(user.uid);
    const page = await listChatMessages(user.uid, campaign?.id ?? null, roleId, { before, limit: CHAT_PAGE_SIZE });
    return Response.json(page, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error(`Loading chat with "${roleId}" failed:`, error);
    return Response.json({ error: 'Could not load this chat. Please try again.' }, { status: 500 });
  }
}
