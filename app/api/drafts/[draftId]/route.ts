import { getCurrentUser } from '@/lib/session';
import { discardAiDraft } from '@/lib/posts/store';

// DELETE /api/drafts/:draftId — removes one of the user's AI drafts from the Posts page.

export const runtime = 'nodejs';

export async function DELETE(_request: Request, ctx: RouteContext<'/api/drafts/[draftId]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { draftId } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(draftId)) return Response.json({ error: 'Draft not found.' }, { status: 404 });
  return (await discardAiDraft(user.uid, draftId)) ? Response.json({ ok: true }) : Response.json({ error: 'Draft not found.' }, { status: 404 });
}
