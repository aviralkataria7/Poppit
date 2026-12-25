import { getCurrentUser } from '@/lib/session';
import { getCampaignAgentStatus } from '@/lib/orchestration/agent-status';

// GET /api/campaigns/:campaignId/agent-status — every agent's live status in the campaign (task,
// current step, timing, what it's waiting for, artifacts) and the campaign computer's state.
// Served from Firestore listeners (lib/firestore-live.ts); polled by the office, roster and popovers.

export const runtime = 'nodejs';

export async function GET(_request: Request, ctx: RouteContext<'/api/campaigns/[campaignId]/agent-status'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const { campaignId } = await ctx.params;

  try {
    const status = await getCampaignAgentStatus(user.uid, campaignId);
    if (!status) return Response.json({ error: 'Campaign not found.' }, { status: 404 });
    return Response.json(status, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error(`Agent status for campaign ${campaignId} failed:`, error);
    return Response.json({ error: 'Could not load agent status.' }, { status: 500 });
  }
}
