import 'server-only';
import { Sandbox } from '@e2b/desktop';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import type { SandboxState } from '@/lib/orchestration/types';

// The campaigns collection (see lib/campaigns.ts; not imported, as it depends on Next request APIs).
const CAMPAIGNS = 'campaigns';

// One E2B desktop sandbox per campaign, shared by all of the campaign's agents, so logins, browser
// sessions and files carry over between tasks. Its id and state live on the campaign document:
//
//   campaigns/{id}.sandbox = { id, state, lock, streamPassword, lastActiveAt, createdAt, error }
//
// Sandboxes pause themselves after SANDBOX_IDLE_MS without activity (E2B lifecycle onTimeout:
// 'pause'), and resume on connect. Every agent action extends the timeout (touchSandbox).
// E2B_API_KEY is read from the server environment by the SDK; nothing here reaches the browser
// except a stream URL, given only to the campaign's owner.

export const SANDBOX_ROOT = '/campaign';
export const SANDBOX_DIRS = { research: `${SANDBOX_ROOT}/research`, assets: `${SANDBOX_ROOT}/assets`, output: `${SANDBOX_ROOT}/output` } as const;

/** Idle time before the sandbox pauses itself (default 3 minutes). */
export const SANDBOX_IDLE_MS = Number(process.env.SANDBOX_IDLE_MS) || 3 * 60_000;
const RESOLUTION: [number, number] = [1280, 800];
/** Another request creating the sandbox for this long or more has failed; take over. */
const CREATING_STALE_MS = 3 * 60_000;
const STREAM_PORT = 6080;

const campaignRef = (campaignId: string) => getAdminDb().collection(CAMPAIGNS).doc(campaignId);

/** Connected sandbox objects, per process, so each action doesn't reconnect. */
const connected = new Map<string, Sandbox>();

export type SandboxRecord = { id: string | null; state: SandboxState };

export async function getSandboxRecord(campaignId: string): Promise<SandboxRecord> {
  const doc = await campaignRef(campaignId).get();
  return { id: doc.get('sandbox.id') ?? null, state: (doc.get('sandbox.state') as SandboxState | undefined) ?? 'none' };
}

/** Updates campaigns/{id}.sandbox fields (shared with the local Chrome provider, lib/sandbox/computer.ts). */
export async function setSandboxFields(campaignId: string, patch: Record<string, unknown>) {
  return setSandbox(campaignId, patch);
}

async function setSandbox(campaignId: string, patch: Record<string, unknown>) {
  const fields = Object.fromEntries(Object.entries(patch).map(([k, v]) => [`sandbox.${k}`, v]));
  await campaignRef(campaignId).update(fields);
}

/**
 * The campaign's sandbox, running: connects to it (resuming it if paused) or creates it the first
 * time, with the /campaign folders. Concurrent callers wait for a single creation.
 */
export async function ensureSandbox(campaignId: string): Promise<Sandbox> {
  // Local test scripts can stand in a sandbox here (never set in the app or the worker).
  const override = (globalThis as { __POPPIT_TEST_SANDBOX__?: Sandbox }).__POPPIT_TEST_SANDBOX__;
  if (override) return override;
  for (let attempt = 0; attempt < 60; attempt++) {
    const claim = await getAdminDb().runTransaction(async (tx) => {
      const doc = await tx.get(campaignRef(campaignId));
      if (!doc.exists) throw new Error(`Campaign ${campaignId} not found.`);
      if (doc.get('status') === 'ended') throw new Error('This campaign has ended, so its computer is no longer available.');
      const id = doc.get('sandbox.id') as string | null | undefined;
      const state = doc.get('sandbox.state') as SandboxState | undefined;
      if (id && state !== 'killed') return { kind: 'connect' as const, id };
      const creatingAt = (doc.get('sandbox.creatingAt') as Timestamp | undefined)?.toMillis() ?? 0;
      if (state === 'creating' && Date.now() - creatingAt < CREATING_STALE_MS) return { kind: 'wait' as const };
      tx.update(campaignRef(campaignId), { 'sandbox.state': 'creating', 'sandbox.creatingAt': Timestamp.now(), 'sandbox.id': null, 'sandbox.error': null });
      return { kind: 'create' as const };
    });

    if (claim.kind === 'wait') {
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    if (claim.kind === 'connect') {
      try {
        return await connectSandbox(campaignId, claim.id);
      } catch (error) {
        // Gone on E2B's side (expired or killed): start a fresh one.
        console.warn(`Sandbox ${claim.id} for campaign ${campaignId} could not be resumed; creating a new one:`, error);
        connected.delete(claim.id);
        await setSandbox(campaignId, { id: null, state: 'killed', streamPassword: null });
        continue;
      }
    }

    try {
      const sandbox = await Sandbox.create({ timeoutMs: SANDBOX_IDLE_MS, lifecycle: { onTimeout: 'pause' }, resolution: RESOLUTION, metadata: { campaignId } });
      await sandbox.commands.run(`mkdir -p ${Object.values(SANDBOX_DIRS).join(' ')}`, { user: 'root' });
      await sandbox.commands.run(`chown -R user:user ${SANDBOX_ROOT}`, { user: 'root' }).catch(() => {});
      connected.set(sandbox.sandboxId, sandbox);
      await setSandbox(campaignId, {
        id: sandbox.sandboxId,
        state: 'running',
        streamPassword: null,
        createdAt: Timestamp.now(),
        lastActiveAt: Timestamp.now(),
        lock: null,
      });
      return sandbox;
    } catch (error) {
      await setSandbox(campaignId, { state: 'none', error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }
  throw new Error('Timed out waiting for the sandbox to be created.');
}

async function connectSandbox(campaignId: string, sandboxId: string): Promise<Sandbox> {
  const cached = connected.get(sandboxId);
  // A cached object may point at a sandbox that paused itself; connect again to resume it.
  if (cached && (await cached.isRunning().catch(() => false))) {
    await touchSandbox(campaignId, cached);
    return cached;
  }
  const sandbox = await Sandbox.connect(sandboxId, { timeoutMs: SANDBOX_IDLE_MS });
  connected.set(sandboxId, sandbox);
  await setSandbox(campaignId, { state: 'running', lastActiveAt: Timestamp.now() });
  return sandbox;
}

let lastTouch = new Map<string, number>();

/** Activity: pushes the idle timeout back (at most every 20 s per sandbox). */
export async function touchSandbox(campaignId: string, sandbox: Sandbox): Promise<void> {
  const now = Date.now();
  if (now - (lastTouch.get(sandbox.sandboxId) ?? 0) < 20_000) return;
  lastTouch.set(sandbox.sandboxId, now);
  await sandbox.setTimeout(SANDBOX_IDLE_MS).catch(() => {});
  await setSandbox(campaignId, { lastActiveAt: Timestamp.now() }).catch(() => {});
}

export async function pauseSandbox(campaignId: string): Promise<void> {
  const { id } = await getSandboxRecord(campaignId);
  if (!id) return;
  try {
    await Sandbox.pause(id);
  } catch (error) {
    console.warn(`Pausing sandbox ${id} failed (it may already be paused):`, error);
  }
  connected.delete(id);
  await setSandbox(campaignId, { state: 'paused' });
}

export async function killSandbox(campaignId: string): Promise<void> {
  const { id } = await getSandboxRecord(campaignId);
  if (id) {
    await Sandbox.kill(id).catch((error) => console.warn(`Killing sandbox ${id} failed:`, error));
    connected.delete(id);
  }
  await setSandbox(campaignId, { id: null, state: 'killed', lock: null, streamPassword: null });
}

/** Reads the real state from E2B and records it (the cron uses this to notice auto-pauses). */
export async function syncSandboxState(campaignId: string): Promise<SandboxState> {
  const { id, state } = await getSandboxRecord(campaignId);
  if (!id || state === 'killed' || state === 'creating') return state;
  try {
    const info = await Sandbox.getInfo(id);
    const real: SandboxState = info.state === 'paused' ? 'paused' : 'running';
    if (real !== state) await setSandbox(campaignId, { state: real });
    if (real === 'paused') connected.delete(id);
    return real;
  } catch {
    await setSandbox(campaignId, { id: null, state: 'killed', streamPassword: null });
    return 'killed';
  }
}

/**
 * A noVNC URL showing the sandbox's desktop. Starts the stream (password-protected) if needed. The
 * password is kept on the campaign so later requests can build the URL without restarting it.
 * Only call this for the campaign's owner.
 */
export async function getStreamUrl(campaignId: string, { viewOnly }: { viewOnly: boolean }): Promise<string> {
  const sandbox = await ensureSandbox(campaignId);
  let password = (await campaignRef(campaignId).get()).get('sandbox.streamPassword') as string | null | undefined;
  const running = await sandbox.commands
    .run('pgrep -x x11vnc', { user: 'root' })
    .then(() => true)
    .catch(() => false);

  if (!running || !password) {
    if (running) await sandbox.stream.stop().catch(() => {});
    await sandbox.stream.start({ requireAuth: true });
    password = sandbox.stream.getAuthKey();
    await setSandbox(campaignId, { streamPassword: password });
  }

  const url = new URL(`https://${sandbox.getHost(STREAM_PORT)}/vnc.html`);
  url.searchParams.set('autoconnect', 'true');
  url.searchParams.set('resize', 'scale');
  if (viewOnly) url.searchParams.set('view_only', 'true');
  url.searchParams.set('password', password!);
  return url.toString();
}
