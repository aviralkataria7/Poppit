import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import type { SpecialistId } from '@/lib/orchestration/types';

// The campaigns collection (see lib/campaigns.ts; not imported, as it depends on Next request APIs).
const CAMPAIGNS = 'campaigns';

// One user of a campaign's sandbox at a time: an agent running a task, or the user during
// "Login now". The lock lives on the campaign document (campaigns/{id}.sandbox.lock) and expires on
// its own, so a crashed worker can never block the sandbox for long. Holders renew it while working.

export const LOCK_TTL_MS = 15 * 60_000;

export type LockHolder = {
  kind: 'agent' | 'user';
  taskId: string;
  /** The agent's run; null when the user holds the lock. */
  runId: string | null;
  agentType: SpecialistId | null;
};

const campaignRef = (campaignId: string) => getAdminDb().collection(CAMPAIGNS).doc(campaignId);

const sameHolder = (a: LockHolder | undefined | null, b: LockHolder) =>
  !!a && a.kind === b.kind && a.taskId === b.taskId && (a.runId ?? null) === (b.runId ?? null);

/** Takes (or re-takes) the lock. Returns false if someone else holds an unexpired lock. */
export async function acquireSandboxLock(campaignId: string, holder: LockHolder, ttlMs = LOCK_TTL_MS): Promise<boolean> {
  return getAdminDb().runTransaction(async (tx) => {
    const doc = await tx.get(campaignRef(campaignId));
    if (!doc.exists) throw new Error(`Campaign ${campaignId} not found.`);
    const lock = doc.get('sandbox.lock') as (LockHolder & { expiresAt: Timestamp }) | null | undefined;
    const free = !lock || lock.expiresAt.toMillis() <= Date.now() || sameHolder(lock, holder);
    if (!free) return false;
    tx.update(campaignRef(campaignId), { 'sandbox.lock': { ...holder, expiresAt: Timestamp.fromMillis(Date.now() + ttlMs) } });
    return true;
  });
}

/** Extends the holder's lock. Returns false if it no longer holds it. */
export async function renewSandboxLock(campaignId: string, holder: LockHolder, ttlMs = LOCK_TTL_MS): Promise<boolean> {
  return getAdminDb().runTransaction(async (tx) => {
    const doc = await tx.get(campaignRef(campaignId));
    if (!sameHolder(doc.get('sandbox.lock'), holder)) return false;
    tx.update(campaignRef(campaignId), { 'sandbox.lock.expiresAt': Timestamp.fromMillis(Date.now() + ttlMs) });
    return true;
  });
}

/** Releases the lock if this holder has it (never someone else's). */
export async function releaseSandboxLock(campaignId: string, holder: LockHolder): Promise<void> {
  await getAdminDb().runTransaction(async (tx) => {
    const doc = await tx.get(campaignRef(campaignId));
    if (sameHolder(doc.get('sandbox.lock'), holder)) tx.update(campaignRef(campaignId), { 'sandbox.lock': null });
  });
}

/** The current, unexpired lock holder, if any. */
export async function currentLockHolder(campaignId: string): Promise<LockHolder | null> {
  const lock = (await campaignRef(campaignId).get()).get('sandbox.lock') as (LockHolder & { expiresAt: Timestamp }) | null | undefined;
  return lock && lock.expiresAt.toMillis() > Date.now() ? lock : null;
}
