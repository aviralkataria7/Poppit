import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign, listUserCampaigns } from '@/lib/campaigns';
import { getPostingAccounts } from '@/lib/integrations/store';
import { getSyncState, listAnalyticsPosts, STALE_AFTER_MS } from '@/lib/analytics/store';
import { AnalyticsView, type RangeDays } from '@/components/analytics/analytics-view';

export const metadata: Metadata = { title: 'Analytics · Poppit' };

const RANGES: RangeDays[] = [7, 30, 90];

/**
 * Analytics for a date range (?range=7|30|90) and a campaign (?campaign=<id>|all; defaults to the
 * active campaign). Data comes from the user's connected YouTube and Instagram accounts, synced
 * into the database; the page re-syncs in the background when it's stale.
 */
export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ range?: string; campaign?: string }> }) {
  const user = await requireUser();
  const active = await getActiveCampaign(user.uid);
  if (!active) redirect('/campaigns/new');

  const params = await searchParams;
  const days = RANGES.find((r) => String(r) === params.range) ?? 30;
  const [campaigns, connection, sync] = await Promise.all([listUserCampaigns(user.uid), getPostingAccounts(user.uid), getSyncState(user.uid)]);
  const campaignId = params.campaign === 'all' ? null : (campaigns.find((c) => c.id === params.campaign)?.id ?? active.id);

  // A day of margin either side: the browser buckets by its own time zone.
  const since = Date.now() - (days + 1) * 86_400_000;
  const [records, allRecords] = await Promise.all([
    listAnalyticsPosts(user.uid, { since, campaignId }),
    campaignId ? listAnalyticsPosts(user.uid, { since }) : Promise.resolve(null),
  ]);

  return (
    <AnalyticsView
      records={records}
      outsideCampaign={allRecords ? allRecords.length - records.length : 0}
      days={days}
      campaignId={campaignId}
      campaigns={campaigns.map((c) => ({ id: c.id, name: c.name }))}
      connected={connection.connected}
      sync={{ ...sync, stale: !sync.syncedAt || Date.now() - sync.syncedAt > STALE_AFTER_MS }}
    />
  );
}
