import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { getAdminDb } from '@/lib/firebase-admin';
import { importBrandFromWebsite } from '@/lib/brand-import';

// POST /api/campaigns/:id/brand/import { url } — reads the brand's website and suggests a brand
// profile (text, category, links, logo, colours). Nothing is saved: the form shows the
// suggestions and the user saves them.

export const runtime = 'nodejs';
export const maxDuration = 90;

export async function POST(request: Request, ctx: RouteContext<'/api/campaigns/[campaignId]/brand/import'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { campaignId } = await ctx.params;
  const campaign = await getAdminDb().collection('campaigns').doc(campaignId).get();
  if (!campaign.exists || campaign.get('ownerId') !== user.uid) return Response.json({ error: 'Campaign not found.' }, { status: 404 });
  const parsed = z.object({ url: z.string().trim().min(3).max(300) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Enter the brand’s website, like akmg.com.' }, { status: 400 });
  try {
    return Response.json(await importBrandFromWebsite(user.uid, campaignId, parsed.data.url));
  } catch (error) {
    const message = error instanceof Error && error.message ? error.message : 'That website couldn’t be read.';
    // Network errors from fetch are unhelpful as is.
    return Response.json({ error: /fetch failed|ENOTFOUND|ECONN|aborted|timeout/i.test(message) ? 'That website couldn’t be reached. Check the address and try again.' : message }, { status: 400 });
  }
}
