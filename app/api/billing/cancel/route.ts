import { getCurrentUser } from '@/lib/session';
import { cancelSubscription } from '@/lib/billing';

// POST /api/billing/cancel — cancels the Cashfree subscription; the account goes back to Free.

export const runtime = 'nodejs';

export async function POST() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  try {
    await cancelSubscription(user.uid);
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Could not cancel.' }, { status: 409 });
  }
}
