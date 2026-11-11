import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { PLANS, isPlanId, type PlanId } from '@/lib/plans';

// Plans and billing. The user's plan lives on users/{uid}.billing:
//   { plan, status, subscriptionId, phone, currentPeriodEnd, updatedAt }
// Payments go through Cashfree Subscriptions (REST API, no SDK on the server):
//   1. POST /subscriptions creates a monthly INR subscription for the plan (amount from
//      lib/plans.ts) and returns a session id; the browser opens Cashfree's hosted checkout with it.
//   2. The customer authorises it (UPI Autopay, card or eNACH) and returns to Settings → Plan &
//      billing, which syncs it; the webhook (app/api/billing/webhook) does the same for every change.
//   3. Both always re-fetch the subscription from Cashfree (GET /subscriptions/:id), so the plan
//      never trusts a redirect or an unverified payload.
// Switching plans starts a new subscription; once it's active the old one is cancelled.
//
// Env (server only): CASHFREE_CLIENT_ID, CASHFREE_CLIENT_SECRET, CASHFREE_ENV (sandbox | production),
// CASHFREE_WEBHOOK_SECRET (optional; defaults to the client secret).
// Without them everyone is on the Free plan and upgrading explains what's missing.

const API_VERSION = '2025-01-01';
const userRef = (uid: string) => getAdminDb().collection('users').doc(uid);

export const cashfreeMode = (): 'sandbox' | 'production' => (process.env.CASHFREE_ENV === 'production' ? 'production' : 'sandbox');
const apiBase = () => (cashfreeMode() === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg');
export const billingConfigured = () => Boolean(process.env.CASHFREE_CLIENT_ID && process.env.CASHFREE_CLIENT_SECRET);

export type Billing = { plan: PlanId; status: string | null; currentPeriodEnd: number | null; hasSubscription: boolean; phone: string | null };

export async function getBilling(uid: string): Promise<Billing> {
  const b = (await userRef(uid).get()).get('billing') ?? {};
  // A subscription that lapsed falls back to Free.
  const active = b.status === 'active' || b.status === 'past_due';
  return {
    plan: active && isPlanId(b.plan) ? b.plan : 'free',
    status: b.status ?? null,
    currentPeriodEnd: b.currentPeriodEnd instanceof Timestamp ? b.currentPeriodEnd.toMillis() : null,
    hasSubscription: active && Boolean(b.subscriptionId),
    phone: typeof b.phone === 'string' ? b.phone : null,
  };
}

const monthStart = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
};

export type Usage = { campaigns: number; tasksThisMonth: number };

export async function getUsage(uid: string): Promise<Usage> {
  const db = getAdminDb();
  const [campaigns, tasks] = await Promise.all([
    db.collection('campaigns').where('ownerId', '==', uid).get(),
    userRef(uid).collection('tasks').where('createdAt', '>=', Timestamp.fromDate(monthStart())).count().get(),
  ]);
  return { campaigns: campaigns.docs.filter((c) => c.get('status') !== 'ended').length, tasksThisMonth: tasks.data().count };
}

/** Why a new campaign isn't allowed on this plan, or null. */
export async function campaignLimitProblem(uid: string): Promise<string | null> {
  const [{ plan }, usage] = await Promise.all([getBilling(uid), getUsage(uid)]);
  const limit = PLANS[plan].limits.campaigns;
  return usage.campaigns >= limit ? `Your ${PLANS[plan].name} plan includes ${limit} active campaign${limit === 1 ? '' : 's'}. End one, or upgrade in Settings → Plan & billing.` : null;
}

/** Why `count` more agent tasks can't be planned this month, or null. */
export async function taskLimitProblem(uid: string, count: number): Promise<string | null> {
  const [{ plan }, usage] = await Promise.all([getBilling(uid), getUsage(uid)]);
  const limit = PLANS[plan].limits.tasksPerMonth;
  return usage.tasksThisMonth + count > limit
    ? `This month's AI team tasks are used up on the ${PLANS[plan].name} plan (${usage.tasksThisMonth} of ${limit}). Upgrade in Settings → Plan & billing, or wait until next month.`
    : null;
}

async function cashfree<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    method,
    headers: {
      'x-client-id': process.env.CASHFREE_CLIENT_ID ?? '',
      'x-client-secret': process.env.CASHFREE_CLIENT_SECRET ?? '',
      'x-api-version': API_VERSION,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.message ? `Cashfree: ${data.message}` : `Cashfree returned ${res.status}.`);
  return data;
}

export type CashfreeSubscription = {
  subscription_id: string;
  subscription_status: string;
  next_schedule_date?: string | null;
  subscription_tags?: Record<string, string> | null;
};

/** Cashfree's status → ours. Pending ones (link not yet used, bank approval) don't change the plan. */
function statusOf(s: string): 'active' | 'past_due' | 'pending' | 'canceled' {
  if (s === 'ACTIVE') return 'active';
  if (s === 'ON_HOLD') return 'past_due';
  if (s === 'INITIALIZED' || s === 'INITIALISED' || s === 'BANK_APPROVAL_PENDING') return 'pending';
  return 'canceled'; // CANCELLED, CUSTOMER_CANCELLED, CUSTOMER_PAUSED, EXPIRED, LINK_EXPIRED, COMPLETED, CARD_EXPIRED
}

const PHONE = /^[6-9]\d{9}$/;
/** An Indian mobile number as Cashfree wants it (10 digits), or null. */
export const normalisePhone = (raw: string) => {
  const digits = raw.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  return PHONE.test(digits) ? digits : null;
};

/** Starts a monthly subscription to `plan`. Returns the session id for Cashfree's hosted checkout. */
export async function startSubscription(
  user: { uid: string; email?: string; name?: string | null },
  plan: PlanId,
  phone: string,
  appUrl: string,
): Promise<{ sessionId: string; mode: 'sandbox' | 'production' }> {
  if (!billingConfigured()) throw new Error('Billing isn’t set up yet: add the Cashfree keys to the server environment.');
  if (plan === 'free') throw new Error('Choose a paid plan.');
  if (!user.email) throw new Error('Your account needs an email address to subscribe.');
  const p = PLANS[plan];
  const subscriptionId = `poppit_${plan}_${user.uid.slice(0, 24)}_${Date.now()}`;
  const sub = await cashfree<{ subscription_session_id: string }>('POST', '/subscriptions', {
    subscription_id: subscriptionId,
    customer_details: { customer_name: user.name || user.email.split('@')[0], customer_email: user.email, customer_phone: phone },
    plan_details: {
      plan_name: `Poppit ${p.name}`,
      plan_type: 'PERIODIC',
      plan_currency: 'INR',
      plan_amount: p.priceInr,
      plan_max_amount: p.priceInr,
      plan_interval_type: 'MONTH',
      plan_intervals: 1,
      plan_note: `Poppit ${p.name} monthly`,
    },
    authorization_details: { authorization_amount: 1, authorization_amount_refund: true, payment_methods: ['upi', 'card', 'enach'] },
    subscription_meta: { return_url: `${appUrl}/dashboard/settings/billing?checkout=done&sub=${encodeURIComponent(subscriptionId)}` },
    subscription_expiry_time: new Date(Date.now() + 10 * 365 * 86_400_000).toISOString(),
    subscription_tags: { uid: user.uid, plan },
  });
  await userRef(user.uid).set({ billing: { phone, pendingSubscriptionId: subscriptionId, updatedAt: Timestamp.now() } }, { merge: true });
  return { sessionId: sub.subscription_session_id, mode: cashfreeMode() };
}

/** Fetches a subscription from Cashfree and applies it to its owner's plan. Returns what it did. */
export async function syncSubscription(subscriptionId: string, expectedUid?: string): Promise<string> {
  if (!/^poppit_[a-z]+_[A-Za-z0-9]+_\d+$/.test(subscriptionId)) return 'not a Poppit subscription';
  const sub = await cashfree<CashfreeSubscription>('GET', `/subscriptions/${encodeURIComponent(subscriptionId)}`);
  const uid = sub.subscription_tags?.uid;
  const plan = sub.subscription_tags?.plan;
  if (!uid || !isPlanId(plan)) return 'no owner tags';
  if (expectedUid && uid !== expectedUid) return 'not yours';
  const status = statusOf(sub.subscription_status);

  const ref = userRef(uid);
  const previous = await getAdminDb().runTransaction(async (tx) => {
    const b = (await tx.get(ref)).get('billing') ?? {};
    const isCurrent = b.subscriptionId === subscriptionId;
    // A new subscription only takes over once it's active; until then the current plan stays.
    if (!isCurrent && status !== 'active') return { skipped: true as const };
    tx.set(
      ref,
      {
        billing: {
          plan: status === 'canceled' ? 'free' : plan,
          status,
          subscriptionId,
          currentPeriodEnd: sub.next_schedule_date ? Timestamp.fromDate(new Date(sub.next_schedule_date)) : null,
          ...(b.pendingSubscriptionId === subscriptionId ? { pendingSubscriptionId: null } : {}),
          updatedAt: Timestamp.now(),
        },
      },
      { merge: true },
    );
    return { skipped: false as const, replaced: !isCurrent && typeof b.subscriptionId === 'string' && (b.status === 'active' || b.status === 'past_due') ? (b.subscriptionId as string) : null };
  });
  if (previous.skipped) return `ignored ${sub.subscription_status} for a subscription that isn't current`;
  // Switching plans: the old subscription stops once the new one is active.
  if (previous.replaced) await cancelOnCashfree(previous.replaced).catch((e) => console.error('Cancelling the previous subscription failed:', e));
  return `${uid}: ${plan} ${status}`;
}

async function cancelOnCashfree(subscriptionId: string) {
  await cashfree('POST', `/subscriptions/${encodeURIComponent(subscriptionId)}/manage`, { subscription_id: subscriptionId, action: 'CANCEL' });
}

/** Cancels the user's subscription (back to Free). */
export async function cancelSubscription(uid: string): Promise<void> {
  const b = (await userRef(uid).get()).get('billing') ?? {};
  if (!billingConfigured() || !b.subscriptionId) throw new Error('There’s no subscription to cancel.');
  await cancelOnCashfree(b.subscriptionId);
  await syncSubscription(b.subscriptionId, uid);
}

/** Verifies a Cashfree webhook: base64 HMAC-SHA256 of timestamp + raw body. */
export function verifyCashfreeSignature(payload: string, signature: string | null, timestamp: string | null, toleranceSec = 300): boolean {
  const secret = process.env.CASHFREE_WEBHOOK_SECRET || process.env.CASHFREE_CLIENT_SECRET;
  if (!secret || !signature || !timestamp) return false;
  // Cashfree sends the timestamp in milliseconds (older payloads used seconds).
  const t = Number(timestamp);
  const ms = t > 1e12 ? t : t * 1000;
  if (!t || Math.abs(Date.now() - ms) > toleranceSec * 1000) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(timestamp + payload).digest('base64'));
  const got = Buffer.from(signature);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** Applies a Cashfree subscription webhook (re-fetching the subscription from Cashfree). */
export async function applyCashfreeEvent(event: { type?: string; data?: { subscription_details?: { subscription_id?: string }; subscription_id?: string } }): Promise<string> {
  if (!event.type?.startsWith('SUBSCRIPTION_')) return 'ignored';
  const id = event.data?.subscription_details?.subscription_id ?? event.data?.subscription_id;
  return id ? syncSubscription(id) : 'no subscription id';
}
