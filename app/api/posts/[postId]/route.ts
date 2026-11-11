import { getCurrentUser } from '@/lib/session';
import { postBodySchema } from '@/lib/posts/validate';
import { removePost, savePost } from '@/lib/posts/service';

// PATCH  /api/posts/:postId — edits a post that hasn't been published yet: its content and/or its
//                             schedule. Rescheduling queues it for the new time; saving it as a
//                             draft cancels it.
// DELETE /api/posts/:postId — deletes one of the user's posts (a scheduled one then isn't published).

export const runtime = 'nodejs';
export const maxDuration = 120;

const validId = (id: string) => /^[A-Za-z0-9]{1,64}$/.test(id);

export async function PATCH(request: Request, ctx: RouteContext<'/api/posts/[postId]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { postId } = await ctx.params;
  if (!validId(postId)) return Response.json({ error: 'Invalid request.' }, { status: 400 });

  const parsed = postBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Some post details aren’t valid. Check the fields and try again.' }, { status: 400 });

  // The post's own campaign is used (savePost reads it); campaignId here is only a fallback.
  const result = await savePost(user.uid, { campaignId: '', body: parsed.data, postId });
  return result.ok ? Response.json({ post: result.post }) : Response.json({ error: result.error }, { status: result.status });
}

export async function DELETE(_request: Request, ctx: RouteContext<'/api/posts/[postId]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { postId } = await ctx.params;
  if (!validId(postId)) return Response.json({ error: 'Invalid request.' }, { status: 400 });
  const result = await removePost(user.uid, postId);
  return result.ok ? Response.json({ ok: true }) : Response.json({ error: result.error }, { status: result.status });
}
