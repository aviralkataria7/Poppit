import type { Metadata } from 'next';
import { requireUser } from '@/lib/session';
import { billingConfigured, getBilling, getUsage } from '@/lib/billing';
import { BillingView } from '@/components/settings/billing-view';

export const metadata: Metadata = { title: 'Plan & billing · Poppit' };

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ checkout?: string; sub?: string }> }) {
  const user = await requireUser();
  const [billing, usage, { sub }] = await Promise.all([getBilling(user.uid), getUsage(user.uid), searchParams]);
  return <BillingView billing={billing} usage={usage} configured={billingConfigured()} returnedSubscriptionId={sub ?? null} />;
}
