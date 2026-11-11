import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { getAdminDb } from '@/lib/firebase-admin';
import { listOffices } from '@/lib/offices';
import { listUserCampaigns, setActiveCampaignCookie, ACTIVE_CAMPAIGN_COOKIE } from '@/lib/campaigns';
import { deleteCampaignData, updateCampaign } from '@/lib/campaign-admin';
import { PRESET_ICON_KEYS } from '@/components/campaign/campaign-icons';
import { cookies } from 'next/headers';

// PATCH  /api/campaigns/:id  { name?, icon?, officeId? }   Settings → Campaigns
// DELETE /api/campaigns/:id  { confirm: <campaign name> }   deletes it and all of its data

export const runtime = 'nodejs';
export const maxDuration = 120;

const DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const patchSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  icon: z
    .union([z.object({ type: z.literal('preset'), key: z.string() }), z.object({ type: z.literal('upload'), dataUrl: z.string().max(200_000).regex(DATA_URL) })])
    .optional(),
  officeId: z.string().max(100).optional(),
});

export async function PATCH(request: Request, ctx: RouteContext<'/api/campaigns/[campaignId]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { campaignId } = await ctx.params;
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Check the fields and try again.' }, { status: 400 });
  const { icon, officeId } = parsed.data;
  if (icon?.type === 'preset' && !PRESET_ICON_KEYS.includes(icon.key)) return Response.json({ error: 'Choose a valid icon.' }, { status: 400 });
  if (officeId && !(await listOffices()).some((o) => o.id === officeId)) return Response.json({ error: 'Choose an office.' }, { status: 400 });
  const ok = await updateCampaign(user.uid, campaignId, parsed.data);
  return ok ? Response.json({ ok: true }) : Response.json({ error: 'Campaign not found.' }, { status: 404 });
}

export async function DELETE(request: Request, ctx: RouteContext<'/api/campaigns/[campaignId]'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { campaignId } = await ctx.params;
  const doc = await getAdminDb().collection('campaigns').doc(campaignId).get();
  if (!doc.exists || doc.get('ownerId') !== user.uid) return Response.json({ error: 'Campaign not found.' }, { status: 404 });
  const body = await request.json().catch(() => null);
  if (typeof body?.confirm !== 'string' || body.confirm.trim() !== String(doc.get('name')).trim()) {
    return Response.json({ error: 'Type the campaign name exactly to confirm.' }, { status: 400 });
  }
  try {
    await deleteCampaignData(user.uid, campaignId);
  } catch (error) {
    console.error(`Deleting campaign ${campaignId} failed:`, error);
    return Response.json({ error: 'Could not delete the campaign. Please try again.' }, { status: 500 });
  }
  // If it was the open campaign, switch to another one (or to creating a new one).
  const jar = await cookies();
  if (jar.get(ACTIVE_CAMPAIGN_COOKIE)?.value === campaignId) {
    const next = (await listUserCampaigns(user.uid)).find((c) => c.id !== campaignId);
    if (next) await setActiveCampaignCookie(next.id);
    else jar.delete(ACTIVE_CAMPAIGN_COOKIE);
  }
  return Response.json({ ok: true });
}
