'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, CreditCard, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PLANS, PLAN_IDS, formatPrice, type PlanId } from '@/lib/plans';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { settingsCard, secondaryButton } from './settings-nav';

// Settings → Plan & billing: the current plan, this month's usage, and upgrading or managing the
// subscription through Cashfree (hosted checkout: UPI Autopay, card or eNACH).

type Props = {
  billing: { plan: PlanId; status: string | null; currentPeriodEnd: number | null; hasSubscription: boolean; phone: string | null };
  usage: { campaigns: number; tasksThisMonth: number };
  configured: boolean;
  /** Set when Cashfree's checkout has just returned here. */
  returnedSubscriptionId: string | null;
};

type CashfreeSdk = { subscriptionsCheckout: (o: { subsSessionId: string; redirectTarget: '_self' }) => Promise<{ error?: { message?: string } }> };
declare global {
  interface Window {
    Cashfree?: (o: { mode: 'sandbox' | 'production' }) => CashfreeSdk;
  }
}

/** Loads Cashfree's checkout script once. */
function loadCashfree(): Promise<NonNullable<Window['Cashfree']>> {
  if (window.Cashfree) return Promise.resolve(window.Cashfree);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
    script.onload = () => (window.Cashfree ? resolve(window.Cashfree) : reject(new Error('Cashfree didn’t load.')));
    script.onerror = () => reject(new Error('Couldn’t load Cashfree’s checkout. Check your connection.'));
    document.head.appendChild(script);
  });
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(1, limit)) * 100));
  // Using everything you're allowed is normal (one campaign on Free); only going over is a problem.
  const tone = used > limit ? '#B42318' : pct >= 100 ? '#E89B00' : '#7C5CFF';
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium text-[#20212A]">{label}</span>
        <span className="tabular-nums text-[#20212A]/60">
          {used.toLocaleString()} of {limit.toLocaleString()}
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-[#F4F2F9]" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: tone }} />
      </div>
      {used >= limit && <span className={cn('text-xs font-medium', used > limit ? 'text-[#B42318]' : 'text-[#B87A00]')}>{used > limit ? 'Over your plan’s limit' : 'All included used'}</span>}
    </div>
  );
}

export function BillingView({ billing, usage, configured, returnedSubscriptionId }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<PlanId | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [phone, setPhone] = useState(billing.phone ?? '');
  const [syncing, setSyncing] = useState(Boolean(returnedSubscriptionId));
  const synced = useRef(false);
  const current = PLANS[billing.plan];

  // Back from Cashfree: check the subscription with Cashfree, then show the updated plan.
  useEffect(() => {
    if (!returnedSubscriptionId || synced.current) return;
    synced.current = true;
    fetch('/api/billing/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscriptionId: returnedSubscriptionId }) })
      .catch(() => null)
      .finally(() => {
        setSyncing(false);
        router.replace('/dashboard/settings/billing?checkout=done');
        router.refresh();
      });
  }, [returnedSubscriptionId, router]);

  const post = async (path: string, body: object) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Something went wrong. Please try again.');
    return data;
  };

  const subscribe = async (plan: PlanId) => {
    setBusy(plan);
    setError(null);
    try {
      const { sessionId, mode } = await post('/api/billing/checkout', { plan, phone });
      const Cashfree = await loadCashfree();
      const result = await Cashfree({ mode }).subscriptionsCheckout({ subsSessionId: sessionId, redirectTarget: '_self' });
      if (result?.error) throw new Error(result.error.message || 'Checkout didn’t open.');
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    }
  };

  const cancel = async () => {
    setBusy('cancel');
    setError(null);
    try {
      await post('/api/billing/cancel', {});
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not cancel.');
    }
    setBusy(null);
  };

  return (
    <div className="grid gap-6">
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title={`Cancel your ${current.name} plan?`}
        description="You’ll move to the Free plan and won’t be charged again."
        confirmLabel="Cancel plan"
        cancelLabel="Keep my plan"
        onConfirm={cancel}
      />
      {returnedSubscriptionId && (
        <p role="status" className="flex items-center gap-2 rounded-2xl bg-[#E2F7EE] px-4 py-3 text-sm text-[#147A58]">
          {syncing && <Loader2 className="size-4 animate-spin" />}
          {syncing ? 'Checking your subscription with Cashfree…' : 'Thanks! If your bank is still approving it, your plan updates here within a few minutes.'}
        </p>
      )}
      <section className={settingsCard} aria-labelledby="plan-title">
        <div className="flex flex-wrap items-start gap-3">
          <span className="flex size-11 items-center justify-center rounded-2xl bg-[#EFEAFF] text-[#7C5CFF]">
            <CreditCard className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="plan-title" className="font-semibold text-[#20212A]">
              {current.name} plan
            </h2>
            <p className="text-sm text-[#20212A]/55">
              {billing.plan === 'free'
                ? 'Free forever. Upgrade for more campaigns and AI team tasks.'
                : `${billing.status === 'past_due' ? 'Payment overdue · ' : ''}Renews ${billing.currentPeriodEnd ? new Date(billing.currentPeriodEnd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'monthly'}.`}
            </p>
          </div>
          {billing.hasSubscription && (
            <button type="button" className={secondaryButton} disabled={!!busy || !configured} onClick={() => setConfirmCancel(true)}>
              {busy === 'cancel' && <Loader2 className="size-4 animate-spin" />} Cancel subscription
            </button>
          )}
        </div>
        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <Meter label="Active campaigns" used={usage.campaigns} limit={current.limits.campaigns} />
          <Meter label="AI team tasks this month" used={usage.tasksThisMonth} limit={current.limits.tasksPerMonth} />
        </div>
      </section>

      <section aria-labelledby="plans-title">
        <h2 id="plans-title" className="sr-only">
          Plans
        </h2>
        <div className="grid gap-4 md:grid-cols-3">
          {PLAN_IDS.map((id) => {
            const p = PLANS[id];
            const isCurrent = id === billing.plan;
            return (
              <div key={id} className={cn(settingsCard, 'flex flex-col', p.highlight && 'ring-2 ring-[#7C5CFF]/40')}>
                <div className="flex items-center gap-2">
                  <h3 className="font-semibold text-[#20212A]">{p.name}</h3>
                  {isCurrent && <span className="rounded-full bg-[#E2F7EE] px-2 py-0.5 text-[11px] font-semibold text-[#1FA97A]">Current</span>}
                </div>
                <p className="mt-1 text-sm text-[#20212A]/55">{p.tagline}</p>
                <p className="mt-4 text-3xl font-bold tracking-tight text-[#20212A]">
                  {formatPrice(p)}
                  <span className="text-sm font-medium text-[#20212A]/45"> / month</span>
                </p>
                <ul className="mt-4 grid gap-1.5 text-sm text-[#20212A]/75">
                  {p.features.map((f) => (
                    <li key={f} className="flex gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-[#1FA97A]" /> {f}
                    </li>
                  ))}
                </ul>
                <div className="mt-auto pt-5">
                  {isCurrent ? (
                    <span className="inline-flex h-10 w-full items-center justify-center rounded-xl bg-[#F4F2F9] text-sm font-semibold text-[#20212A]/55">Your plan</span>
                  ) : id === 'free' ? (
                    <button type="button" className={cn(secondaryButton, 'w-full')} disabled={!billing.hasSubscription || !!busy || !configured} onClick={() => setConfirmCancel(true)}>
                      Downgrade to Free
                    </button>
                  ) : choosing === id ? (
                    <form
                      className="grid gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        subscribe(id);
                      }}
                    >
                      <label className="grid gap-1 text-xs font-medium text-[#20212A]/60">
                        Mobile number (for payment alerts)
                        <input
                          type="tel"
                          inputMode="numeric"
                          autoComplete="tel-national"
                          required
                          autoFocus
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="98765 43210"
                          className="h-10 rounded-xl border border-[#20212A]/12 bg-white px-3 text-sm text-[#20212A] outline-none focus:border-[#7C5CFF]"
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={!!busy}
                        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#20212A] text-sm font-semibold text-white transition hover:bg-[#33343f] disabled:opacity-40"
                      >
                        {busy === id && <Loader2 className="size-4 animate-spin" />} Continue to payment
                      </button>
                      <button type="button" className="text-xs font-medium text-[#20212A]/50 hover:text-[#20212A]" onClick={() => setChoosing(null)} disabled={!!busy}>
                        Back
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      disabled={!!busy || !configured}
                      onClick={() => {
                        setError(null);
                        setChoosing(id);
                      }}
                      className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#20212A] text-sm font-semibold text-white transition hover:bg-[#33343f] disabled:opacity-40"
                    >
                      {billing.plan === 'free' ? `Upgrade to ${p.name}` : `Switch to ${p.name}`}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {error && (
          <p role="alert" className="mt-4 rounded-2xl bg-[#FFF4F4] px-4 py-2.5 text-sm text-[#B42318]">
            {error}
          </p>
        )}
        {configured && <p className="mt-4 text-xs text-[#20212A]/45">Prices in Indian rupees, billed monthly through Cashfree (UPI Autopay, card or bank mandate). Switching plans starts the new one; the old one is cancelled once it’s active.</p>}
        {!configured && <p className="mt-4 text-xs text-[#20212A]/45">Payments aren’t switched on yet (Cashfree keys missing), so everyone is on Free for now.</p>}
      </section>
    </div>
  );
}
