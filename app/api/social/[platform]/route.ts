import { getCurrentUser } from '@/lib/session';
import { isDirectPlatform } from '@/lib/social/oauth';
import { removeDirectAccount } from '@/lib/social/store';

// DELETE /api/social/:platform — disconnects the directly connected account (deletes its tokens).

export const runtime = 'nodejs';

export async function DELETE(_request: Request, ctx: RouteContext<'/api/social/[platform]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { platform } = await ctx.params;
  if (!isDirectPlatform(platform)) return Response.json({ error: 'Unknown platform.' }, { status: 404 });
  await removeDirectAccount(user.uid, platform);
  return Response.json({ ok: true });
}
