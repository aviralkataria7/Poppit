import { getCurrentUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { getAiDraft } from '@/lib/posts/store';
import { postBodySchema } from '@/lib/posts/validate';
import { savePost } from '@/lib/posts/service';

// POST /api/posts — saves a post for the active campaign: title, caption, hashtags, platforms and
// accounts, media (ImageKit URLs) and, when scheduling, the date, time and time zone. A scheduled
// post is queued to publish at its time on the user's connected accounts (lib/posts/service.ts); a draft is
// only saved.

export const runtime = 'nodejs';
// Scheduling copies media into storage so it's still there at publishing time.
export const maxDuration = 120;

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = postBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Some post details aren’t valid. Check the fields and try again.' }, { status: 400 });

  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) return Response.json({ error: 'Create a campaign first.' }, { status: 409 });

  const draft = parsed.data.draftId ? await getAiDraft(user.uid, parsed.data.draftId) : null;
  const result = await savePost(user.uid, { campaignId: campaign.id, body: parsed.data, source: draft ? 'ai' : 'manual', draftId: draft?.id ?? null });
  return result.ok ? Response.json({ post: result.post }) : Response.json({ error: result.error }, { status: result.status });
}
