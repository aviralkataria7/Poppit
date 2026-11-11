import 'server-only';
import type { Sandbox } from '@e2b/desktop';
import { getAdminDb } from '@/lib/firebase-admin';
import type { SandboxState } from '@/lib/orchestration/types';
import { e2bBrowserCommand, type BrowserCommand, type BrowserResult } from './browser';
import {
  closeIdleLocalChromes,
  closeLocalChrome,
  destroyLocalChrome,
  ensureLocalChrome,
  isLocalChromeRunning,
  localChromeVisible,
  runLocalHelper,
  touchLocalChrome,
} from './local-chrome';
import { ensureSandbox, getSandboxRecord, killSandbox, pauseSandbox, SANDBOX_IDLE_MS, setSandboxFields, syncSandboxState, touchSandbox } from './manager';

// The campaign's computer, whichever provider runs it. Agents only need a browser:
//
//   local (default)  Google Chrome on this machine, one per campaign (./local-chrome.ts). Free.
//   e2b              an E2B desktop sandbox (./manager.ts): Chrome plus a desktop and a /campaign
//                    folder, with a live stream. Set BROWSER_PROVIDER=e2b (and E2B_API_KEY).
//
// Both record their state on campaigns/{id}.sandbox ({ id, state, … }) for the UI, and drive Chrome
// with the same helper, so the agent tools don't care which one runs.

export type BrowserProvider = 'local' | 'e2b';
export const browserProvider = (): BrowserProvider => (process.env.BROWSER_PROVIDER?.toLowerCase() === 'e2b' ? 'e2b' : 'local');

/** What the current provider can do, for tools and the UI. */
export function computerFeatures() {
  const provider = browserProvider();
  return {
    provider,
    /** Agents can keep files in /campaign (the sandbox's disk, or the database for local Chrome). */
    files: true,
    /** How the user sees the browser in the app: E2B's stream, or the live screen of local Chrome. */
    view: provider === 'e2b' ? ('stream' as const) : ('live' as const),
    /** Local Chrome also shows a real window on this machine (BROWSER_HEADLESS=false). */
    window: provider === 'local' && localChromeVisible(),
    /** The user can take over for a login in both. */
    userAction: true,
  };
}

export type CampaignComputer = { campaignId: string; id: string; provider: BrowserProvider; sandbox: Sandbox | null; port: number | null };

const localId = (campaignId: string) => `local-${campaignId}`;

async function assertCampaignOpen(campaignId: string) {
  const doc = await getAdminDb().collection('campaigns').doc(campaignId).get();
  if (!doc.exists) throw new Error(`Campaign ${campaignId} not found.`);
  if (doc.get('status') === 'ended') throw new Error('This campaign has ended, so its browser is no longer available.');
}

/** The campaign's computer, running (started or resumed if needed). */
export async function getComputer(campaignId: string): Promise<CampaignComputer> {
  if (browserProvider() === 'e2b') {
    const sandbox = await ensureSandbox(campaignId);
    return { campaignId, id: sandbox.sandboxId, provider: 'e2b', sandbox, port: null };
  }
  await assertCampaignOpen(campaignId);
  const { port, started } = await ensureLocalChrome(campaignId);
  if (started || (await getSandboxRecord(campaignId)).state !== 'running') {
    await setSandboxFields(campaignId, { id: localId(campaignId), state: 'running', error: null }).catch(() => {});
  }
  return { campaignId, id: localId(campaignId), provider: 'local', sandbox: null, port };
}

/** Activity: keeps the computer from going to sleep while agents use it. */
export async function touchComputer(computer: CampaignComputer): Promise<void> {
  if (computer.sandbox) return touchSandbox(computer.campaignId, computer.sandbox);
  return touchLocalChrome(computer.campaignId);
}

/** Puts the computer to sleep (logins are kept). */
export async function pauseComputer(campaignId: string): Promise<void> {
  if (browserProvider() === 'e2b') return pauseSandbox(campaignId);
  await closeLocalChrome(campaignId);
  if ((await getSandboxRecord(campaignId)).state === 'running') await setSandboxFields(campaignId, { state: 'paused' });
}

/** Shuts the computer down for good and deletes its profile (End campaign). */
export async function killComputer(campaignId: string): Promise<void> {
  if (browserProvider() === 'e2b') return killSandbox(campaignId);
  await destroyLocalChrome(campaignId);
  await setSandboxFields(campaignId, { id: null, state: 'killed', lock: null });
}

/** Records the computer's real state (for the UI). */
export async function syncComputerState(campaignId: string): Promise<SandboxState> {
  if (browserProvider() === 'e2b') return syncSandboxState(campaignId);
  const { state } = await getSandboxRecord(campaignId);
  if (state === 'killed' || state === 'none') return state;
  const real: SandboxState = (await isLocalChromeRunning(campaignId)) ? 'running' : 'paused';
  if (real !== state) await setSandboxFields(campaignId, { state: real });
  return real;
}

/** Closes local browsers idle longer than the idle time and records them as asleep. */
export async function sleepIdleComputers(): Promise<number> {
  if (browserProvider() === 'e2b') return 0;
  const closed = await closeIdleLocalChromes(SANDBOX_IDLE_MS);
  for (const campaignId of closed) {
    const { state } = await getSandboxRecord(campaignId).catch(() => ({ state: 'none' as SandboxState }));
    if (state === 'running') await setSandboxFields(campaignId, { state: 'paused' }).catch(() => {});
  }
  return closed.length;
}

/** Runs one browser command in the agent's tab. Page problems come back as data, never thrown. */
export async function browserCommand(computer: CampaignComputer, cmd: BrowserCommand): Promise<BrowserResult> {
  if (computer.sandbox) return e2bBrowserCommand(computer.sandbox, cmd);
  let port = computer.port!;
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await runLocalHelper(computer.campaignId, port, cmd);
    let parsed: BrowserResult;
    try {
      parsed = JSON.parse(out.trim().split('\n').pop() || '{}');
    } catch {
      parsed = { ok: false, error: `The browser helper failed: ${out.slice(-400)}` };
    }
    // Chrome was closed (idle, or by the user): start it again once.
    if ((parsed.error === 'browser_not_running' || /Connection refused|URLError/i.test(parsed.error ?? '')) && attempt === 0) {
      port = (await ensureLocalChrome(computer.campaignId)).port;
      continue;
    }
    await touchLocalChrome(computer.campaignId);
    return parsed;
  }
  return { ok: false, error: 'The browser could not be started.' };
}
