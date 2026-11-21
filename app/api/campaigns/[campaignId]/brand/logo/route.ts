import { getCurrentUser } from '@/lib/session';
import { getAdminDb } from '@/lib/firebase-admin';
import { BrandInputError, saveSvgLogo } from '@/lib/brand-import';

// POST /api/campaigns/:id/brand/logo (multipart: file) — uploads the brand logo. SVG only; scripts,
// event handlers and external links are refused. Returns the logo URL and its main colours. The
// form puts them in the profile; the user saves.

export const runtime = 'nodejs';

export async function POST(request: Request, ctx: RouteContext<'/api/campaigns/[campaignId]/brand/logo'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { campaignId } = await ctx.params;
  const campaign = await getAdminDb().collection('campaigns').doc(campaignId).get();
  if (!campaign.exists || campaign.get('ownerId') !== user.uid) return Response.json({ error: 'Campaign not found.' }, { status: 404 });

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return Response.json({ error: 'Choose an SVG file.' }, { status: 400 });
  if (!/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml') return Response.json({ error: 'Only SVG logos can be uploaded.' }, { status: 400 });
  if (file.size > 500_000) return Response.json({ error: 'That SVG is too large (500 KB max).' }, { status: 400 });
  try {
    return Response.json(await saveSvgLogo(user.uid, campaignId, await file.text()));
  } catch (error) {
    if (error instanceof BrandInputError) return Response.json({ error: error.message }, { status: 400 });
    console.error('Logo upload failed:', error);
    return Response.json({ error: 'The logo couldn’t be uploaded. Please try again.' }, { status: 500 });
  }
}
