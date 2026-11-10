import { getCurrentUser } from '@/lib/session';
import { deletePost, updatePost } from '@/lib/posts/store';
import { postBodySchema, validatePost } from '@/lib/posts/validate';

// PATCH  /api/posts/:postId — edits a post that hasn't been published yet: its content and/or its
//                             schedule (reschedule). Same rules as creating one.
// DELETE /api/posts/:postId — deletes one of the user's posts.

export const runtime = 'nodejs';

const validId = (id: string) => /^[A-Za-z0-9]{1,64}$/.test(id);

export async function PATCH(request: Request, ctx: RouteContext<'/api/posts/[postId]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { postId } = await ctx.params;
  if (!validId(postId)) return Response.json({ error: 'Invalid request.' }, { status: 400 });

  const parsed = postBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Some post details aren’t valid. Check the fields and try again.' }, { status: 400 });
  const checked = validatePost(parsed.data);
  if ('error' in checked) return Response.json({ error: checked.error }, { status: 400 });

  try {
    const post = await updatePost(user.uid, postId, checked.post);
    if (post === 'locked') return Response.json({ error: 'This post has already been published, so it can’t be changed.' }, { status: 409 });
    if (!post) return Response.json({ error: 'Post not found.' }, { status: 404 });
    return Response.json({ post });
  } catch (error) {
    console.error(`Updating post ${postId} failed:`, error);
    return Response.json({ error: 'Could not save the changes. Please try again.' }, { status: 500 });
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<'/api/posts/[postId]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { postId } = await ctx.params;
  if (!validId(postId)) return Response.json({ error: 'Invalid request.' }, { status: 400 });
  return (await deletePost(user.uid, postId)) ? Response.json({ ok: true }) : Response.json({ error: 'Post not found.' }, { status: 404 });
}
