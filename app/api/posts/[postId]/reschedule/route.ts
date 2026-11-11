import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { getPost } from '@/lib/posts/store';
import { savePost } from '@/lib/posts/service';
import type { PostBody } from '@/lib/posts/validate';

// POST /api/posts/:postId/reschedule { date, time, timeZone } — moves a scheduled post to a new
// time (the Calendar's drag and drop). Same path as saving it in the editor: the post is
// re-validated and queued for the new time (the job for the old time does nothing).

export const runtime = 'nodejs';
export const maxDuration = 120;

const schema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{2}:\d{2}$/),
  timeZone: z.string().min(1).max(64),
});

export async function POST(request: Request, ctx: RouteContext<'/api/posts/[postId]/reschedule'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { postId } = await ctx.params;
  if (!/^[A-Za-z0-9]{1,64}$/.test(postId)) return Response.json({ error: 'Invalid request.' }, { status: 400 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Pick a valid date and time.' }, { status: 400 });

  const post = await getPost(user.uid, postId);
  if (!post) return Response.json({ error: 'Post not found.' }, { status: 404 });
  if (post.status !== 'scheduled') return Response.json({ error: 'Only scheduled posts can be moved.' }, { status: 409 });

  // Unchanged time: nothing to do.
  if (post.timeZone === parsed.data.timeZone && post.scheduledLocal?.date === parsed.data.date && post.scheduledLocal?.time === parsed.data.time) {
    return Response.json({ post });
  }

  const body: PostBody = {
    title: post.title,
    caption: post.caption,
    hashtags: post.hashtags,
    platforms: post.platforms,
    targets: post.targets.map(({ platform, accountId }) => ({ platform, accountId })),
    media: post.media,
    options: post.options,
    status: 'scheduled',
    schedule: parsed.data,
    draftId: post.draftId,
  };
  const result = await savePost(user.uid, { campaignId: post.campaignId, body, postId });
  return result.ok ? Response.json({ post: result.post }) : Response.json({ error: result.error }, { status: result.status });
}
