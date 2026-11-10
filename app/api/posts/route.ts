import { getCurrentUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { createPost, getAiDraft } from '@/lib/posts/store';
import { postBodySchema, validatePost } from '@/lib/posts/validate';

// POST /api/posts — saves a post for the active campaign: title, caption, hashtags, platforms,
// media (ImageKit URLs) and, when scheduling, the date, time and time zone. Status is "scheduled"
// (to be published later) or "draft". Publishing itself comes later.

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = postBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Some post details aren’t valid. Check the fields and try again.' }, { status: 400 });

  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) return Response.json({ error: 'Create a campaign first.' }, { status: 409 });

  const checked = validatePost(parsed.data);
  if ('error' in checked) return Response.json({ error: checked.error }, { status: 400 });

  const draft = parsed.data.draftId ? await getAiDraft(user.uid, parsed.data.draftId) : null;
  try {
    const post = await createPost(user.uid, { ...checked.post, campaignId: campaign.id, source: draft ? 'ai' : 'manual', draftId: draft?.id ?? null });
    return Response.json({ post });
  } catch (error) {
    console.error('Saving the post failed:', error);
    return Response.json({ error: 'Could not save the post. Please try again.' }, { status: 500 });
  }
}
