import { getCurrentUser } from '@/lib/session';
import { hideMedia } from '@/lib/media-library';

// DELETE /api/media/library/:id — removes an item from the media library (the file stays, so posts
// that use it keep working).

export const runtime = 'nodejs';

export async function DELETE(_request: Request, ctx: RouteContext<'/api/media/library/[id]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9]{1,64}$/.test(id)) return Response.json({ error: 'Invalid request.' }, { status: 400 });
  return (await hideMedia(user.uid, id)) ? Response.json({ ok: true }) : Response.json({ error: 'Not found.' }, { status: 404 });
}
