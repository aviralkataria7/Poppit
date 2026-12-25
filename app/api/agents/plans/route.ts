import { getCurrentUser } from '@/lib/session';
import { listRecentPlans } from '@/lib/orchestration/store';
import { getActiveCampaign } from '@/lib/campaigns';

// GET /api/agents/plans — the active campaign's recent Master Agent plans, newest first, each with
// its tasks (assignments, statuses, outputs) and activity. Drives the task board and progress.

export const runtime = 'nodejs';

const PLANS_SHOWN = 10;

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });

  try {
    const campaign = await getActiveCampaign(user.uid);
    const plans = await listRecentPlans(user.uid, PLANS_SHOWN, campaign?.id ?? null, { live: true });
    return Response.json({ plans }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Loading plans failed:', error);
    return Response.json({ error: 'Could not load tasks. Please try again.' }, { status: 500 });
  }
}
