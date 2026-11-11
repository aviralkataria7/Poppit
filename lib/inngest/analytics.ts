import { inngest } from './client';
import { listConnectedUids, syncAnalytics } from '@/lib/analytics/store';

// Keeps analytics fresh between visits: every 6 hours, one sync per user with YouTube or Instagram
// connected. Each sync also adds a snapshot, so the growth charts fill in over time.

export const ANALYTICS_SYNC_EVENT = 'analytics/sync';

export const syncUserAnalytics = inngest.createFunction(
  { id: 'sync-user-analytics', name: 'Sync analytics', retries: 2, concurrency: [{ key: 'event.data.uid', limit: 1 }, { limit: 5 }] },
  { event: ANALYTICS_SYNC_EVENT },
  async ({ event, step }) => {
    const { uid } = event.data as { uid: string };
    return step.run('sync', () => syncAnalytics(uid, { force: true }));
  },
);

export const queueAnalyticsSyncs = inngest.createFunction(
  { id: 'queue-analytics-syncs', name: 'Queue analytics syncs', concurrency: { limit: 1 } },
  { cron: '0 */6 * * *' },
  async ({ step }) => {
    const uids = await step.run('connected-users', () => listConnectedUids());
    const hour = new Date().toISOString().slice(0, 13);
    if (uids.length) await step.sendEvent('send-syncs', uids.map((uid) => ({ name: ANALYTICS_SYNC_EVENT, id: `analytics-${uid}-${hour}`, data: { uid } })));
    return { users: uids.length };
  },
);

export const analyticsFunctions = [syncUserAnalytics, queueAnalyticsSyncs];
