import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { billingConfigured, syncSubscription } from '@/lib/billing';

// POST /api/billing/sync { subscriptionId } — after Cashfree's checkout returns, re-reads the
// subscription from Cashfree (never trusting the redirect) and updates the plan.

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = z.object({ subscriptionId: z.string().min(1).max(250) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success || !billingConfigured()) return Response.json({ error: 'Nothing to sync.' }, { status: 400 });
  try {
    return Response.json({ result: await syncSubscription(parsed.data.subscriptionId, user.uid) });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Could not check the subscription.' }, { status: 502 });
  }
}
