import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { normalisePhone, startSubscription } from '@/lib/billing';

// POST /api/billing/checkout { plan, phone } — starts a Cashfree subscription and returns the
// session id the browser opens Cashfree's hosted checkout with.

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = z.object({ plan: z.enum(['pro', 'agency']), phone: z.string().max(20) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Choose a plan.' }, { status: 400 });
  const phone = normalisePhone(parsed.data.phone);
  if (!phone) return Response.json({ error: 'Enter a 10-digit Indian mobile number.' }, { status: 400 });
  try {
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin).replace(/\/+$/, '');
    return Response.json(await startSubscription({ uid: user.uid, email: user.email, name: user.name }, parsed.data.plan, phone, appUrl));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Could not start checkout.' }, { status: 409 });
  }
}
