import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { getAdminDb } from '@/lib/firebase-admin';
import { getSandboxRecord, getStreamUrl } from '@/lib/sandbox/manager';
import { computerFeatures, getComputer } from '@/lib/sandbox/computer';
import { currentLockHolder } from '@/lib/sandbox/lock';

// The campaign computer (E2B sandbox) for the Computer tab.
//   GET                       its state and who is using it
//   POST { action: "view" }   a view-only live stream URL (wakes the sandbox if it is paused)
// Stream URLs carry the stream password, so they are only ever returned to the campaign's owner.

export const runtime = 'nodejs';
export const maxDuration = 60;

async function ownedCampaign(uid: string, campaignId: string) {
  const doc = await getAdminDb().collection('campaigns').doc(campaignId).get();
  return doc.exists && doc.get('ownerId') === uid ? doc : null;
}

export async function GET(_request: Request, ctx: RouteContext<'/api/campaigns/[campaignId]/sandbox'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { campaignId } = await ctx.params;
  if (!(await ownedCampaign(user.uid, campaignId))) return Response.json({ error: 'Campaign not found.' }, { status: 404 });

  const [record, holder] = await Promise.all([getSandboxRecord(campaignId), currentLockHolder(campaignId)]);
  return Response.json({ state: record.state, view: computerFeatures().view, lockedBy: holder?.kind ?? null, agentType: holder?.agentType ?? null }, { headers: { 'Cache-Control': 'no-store' } });
}

const bodySchema = z.object({ action: z.literal('view') });

export async function POST(request: Request, ctx: RouteContext<'/api/campaigns/[campaignId]/sandbox'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { campaignId } = await ctx.params;
  const campaign = await ownedCampaign(user.uid, campaignId);
  if (!campaign) return Response.json({ error: 'Campaign not found.' }, { status: 404 });
  if (!bodySchema.safeParse(await request.json().catch(() => null)).success) return Response.json({ error: 'Invalid request.' }, { status: 400 });
  if (campaign.get('status') === 'ended' || campaign.get('status') === 'ending') {
    return Response.json({ error: 'This campaign has ended, so its computer is gone.' }, { status: 409 });
  }

  try {
    const { view } = computerFeatures();
    // Local Chrome has no stream: starting it is all "view" does (it shows as a window, or runs in the background).
    if (view !== 'stream') {
      await getComputer(campaignId);
      return Response.json({ url: null, view }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const url = await getStreamUrl(campaignId, { viewOnly: true });
    return Response.json({ url, view }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error(`Opening the computer for campaign ${campaignId} failed:`, error);
    return Response.json({ error: 'Could not open the computer right now. Please try again.' }, { status: 502 });
  }
}
