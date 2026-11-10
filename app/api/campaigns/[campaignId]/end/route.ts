import { Timestamp } from 'firebase-admin/firestore';
import { getCurrentUser } from '@/lib/session';
import { getAdminDb } from '@/lib/firebase-admin';
import { inngest } from '@/lib/inngest/client';
import { CAMPAIGN_ENDED_EVENT } from '@/lib/orchestration/types';

// POST /api/campaigns/:campaignId/end — ends the campaign. The background worker then stops its
// plans, saves the computer's files to ImageKit (as campaign artifacts) and kills the sandbox.

export const runtime = 'nodejs';

export async function POST(_request: Request, ctx: RouteContext<'/api/campaigns/[campaignId]/end'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { campaignId } = await ctx.params;

  const ref = getAdminDb().collection('campaigns').doc(campaignId);
  const ended = await getAdminDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || doc.get('ownerId') !== user.uid) return 'missing' as const;
    if (doc.get('status') === 'ended' || doc.get('status') === 'ending') return 'already' as const;
    tx.update(ref, { status: 'ending', endingAt: Timestamp.now() });
    return 'ok' as const;
  });
  if (ended === 'missing') return Response.json({ error: 'Campaign not found.' }, { status: 404 });
  if (ended === 'already') return Response.json({ ok: true, message: 'This campaign is already ending.' });

  try {
    await inngest.send({ name: CAMPAIGN_ENDED_EVENT, id: `campaign-end-${campaignId}`, data: { uid: user.uid, campaignId } });
  } catch (error) {
    // Put it back, so the user can try again.
    await ref.update({ status: 'active' }).catch(() => {});
    console.error(`Ending campaign ${campaignId} failed:`, error);
    return Response.json({ error: 'Could not end the campaign right now. Please try again.' }, { status: 502 });
  }
  return Response.json({ ok: true, message: 'Ending the campaign: saving its files, then shutting down its computer.' });
}
