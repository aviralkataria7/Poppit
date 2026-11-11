import { applyCashfreeEvent, verifyCashfreeSignature } from '@/lib/billing';

// POST /api/billing/webhook — Cashfree subscription events (status changed, payment success or
// failure). The signature is checked before anything is applied, and the subscription is then
// re-read from Cashfree, so the payload itself is only used to know which subscription changed.

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const payload = await request.text();
  if (!verifyCashfreeSignature(payload, request.headers.get('x-webhook-signature'), request.headers.get('x-webhook-timestamp'))) {
    return Response.json({ error: 'Invalid signature.' }, { status: 400 });
  }
  try {
    const result = await applyCashfreeEvent(JSON.parse(payload));
    return Response.json({ received: true, result });
  } catch (error) {
    console.error('Cashfree webhook failed:', error);
    return Response.json({ error: 'Webhook failed.' }, { status: 500 });
  }
}
