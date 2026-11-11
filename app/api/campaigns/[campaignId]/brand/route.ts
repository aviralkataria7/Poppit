import { getCurrentUser } from '@/lib/session';
import { saveCampaignBrand } from '@/lib/brand-store';

// PUT /api/campaigns/:id/brand { about, audience, voice, … } — the campaign's brand profile,
// which every agent reads (lib/brand.ts).

export const runtime = 'nodejs';

export async function PUT(request: Request, ctx: RouteContext<'/api/campaigns/[campaignId]/brand'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { campaignId } = await ctx.params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return Response.json({ error: 'Invalid request.' }, { status: 400 });
  const brand = await saveCampaignBrand(user.uid, campaignId, body);
  return brand ? Response.json({ brand }) : Response.json({ error: 'Campaign not found.' }, { status: 404 });
}
