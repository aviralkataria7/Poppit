import 'server-only';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// Free, self-run browser for the agents: Google Chrome (or Chromium) on this machine, one per
// campaign, each with its own saved profile so logins carry over between tasks and agents. The
// same Python helper as the E2B desktop (lib/sandbox/assets/poppit_browser.py) drives it over the
// Chrome DevTools Protocol; each agent works in its own tab.
//
//   BROWSER_DATA_DIR/{campaignId}/profile      Chrome profile (cookies, logins)
//   BROWSER_DATA_DIR/{campaignId}/state.json   { port, pid, lastUsedAt } of the running Chrome
//   BROWSER_DATA_DIR/{campaignId}/tabs.json    which tab belongs to which agent (the helper's)
//
// State is kept on disk, not in memory, so the web app and the background worker (separate
// processes on the same machine) share one Chrome per campaign. Chrome closes after
// SANDBOX_IDLE_MS without use (the profile stays) and starts again in a second or two.
//
// Env (all optional):
//   CHROME_PATH        the Chrome / Chromium binary (found automatically on macOS and Linux)
//   BROWSER_HEADLESS   "true" / "false"; default: a visible window on a Mac in development
//                      (so you can log in yourself), headless elsewhere
//   BROWSER_DATA_DIR   where profiles live (default ~/.poppit/browsers)

const DATA_DIR = process.env.BROWSER_DATA_DIR || path.join(os.homedir(), '.poppit', 'browsers');
const HELPER = path.join(/* turbopackIgnore: true */ process.cwd(), 'lib/sandbox/assets/poppit_browser.py');
const START_TIMEOUT_MS = 25_000;
const COMMAND_TIMEOUT_MS = 120_000;

type ChromeState = { port: number | null; pid: number | null; lastUsedAt: number };

const safe = (campaignId: string) => campaignId.replace(/[^A-Za-z0-9_-]/g, '_');
const dirOf = (campaignId: string) => path.join(DATA_DIR, safe(campaignId));
const stateFile = (campaignId: string) => path.join(dirOf(campaignId), 'state.json');
const tabsFile = (campaignId: string) => path.join(dirOf(campaignId), 'tabs.json');
const profileDir = (campaignId: string) => path.join(dirOf(campaignId), 'profile');

/** Whether Chrome shows a window (true = the user can see it and log in on this machine). */
export function localChromeVisible(): boolean {
  const env = process.env.BROWSER_HEADLESS?.toLowerCase();
  if (env === 'true' || env === '1') return false;
  if (env === 'false' || env === '0') return true;
  return process.platform === 'darwin' && process.env.NODE_ENV !== 'production';
}

let resolvedBinary: string | null = null;
function chromeBinary(): string {
  if (resolvedBinary) return resolvedBinary;
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ].filter((c): c is string => !!c);
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error('Google Chrome or Chromium was not found on this machine. Install it, or set CHROME_PATH.');
  resolvedBinary = found;
  return found;
}

async function readState(campaignId: string): Promise<ChromeState | null> {
  try {
    return JSON.parse(await readFile(stateFile(campaignId), 'utf8')) as ChromeState;
  } catch {
    return null;
  }
}

async function writeState(campaignId: string, state: ChromeState) {
  await mkdir(dirOf(campaignId), { recursive: true });
  await writeFile(stateFile(campaignId), JSON.stringify(state));
}

async function cdpUp(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
    return res.ok && (await res.text()).includes('Browser');
  } catch {
    return false;
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

const alive = (pid: number | null) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Launches Chrome for the campaign and waits for it to accept DevTools connections. */
async function launch(campaignId: string): Promise<ChromeState> {
  const profile = profileDir(campaignId);
  await mkdir(profile, { recursive: true });
  // A Chrome that crashed can leave its profile lock behind, which makes the next one exit at once.
  await Promise.all(['SingletonLock', 'SingletonSocket', 'SingletonCookie'].map((f) => rm(path.join(profile, f), { force: true })));

  const port = await freePort();
  const args = [
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    // No OS keychain prompt; logins are kept in the profile.
    '--password-store=basic',
    '--use-mock-keychain',
    '--disable-features=Translate,InfiniteSessionRestore',
    '--window-size=1280,800',
    ...(localChromeVisible() ? [] : ['--headless=new']),
    // Chrome refuses to run as root without this (e.g. inside a Docker container).
    ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    'about:blank',
  ];
  const child = spawn(/* turbopackIgnore: true */ chromeBinary(), args, { detached: true, stdio: 'ignore' });
  child.unref();

  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!(await cdpUp(port))) {
    if (Date.now() > deadline) {
      try {
        if (child.pid) process.kill(child.pid);
      } catch {}
      throw new Error('Chrome did not start. Check that Chrome or Chromium is installed (or set CHROME_PATH).');
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  const state = { port, pid: child.pid ?? null, lastUsedAt: Date.now() };
  await writeState(campaignId, state);
  return state;
}

/** Calls already starting Chrome for a campaign (per process), so concurrent tools share one launch. */
const starting = new Map<string, Promise<ChromeState>>();

/** The campaign's running Chrome (started if needed). */
export async function ensureLocalChrome(campaignId: string): Promise<{ port: number; started: boolean }> {
  const current = await readState(campaignId);
  if (current?.port && (await cdpUp(current.port))) return { port: current.port, started: false };
  let pending = starting.get(campaignId);
  if (!pending) {
    pending = launch(campaignId).finally(() => starting.delete(campaignId));
    starting.set(campaignId, pending);
  }
  const state = await pending;
  return { port: state.port!, started: true };
}

const lastTouch = new Map<string, number>();
/** Records activity (at most every 10 s), which keeps Chrome from being closed as idle. */
export async function touchLocalChrome(campaignId: string): Promise<void> {
  if (Date.now() - (lastTouch.get(campaignId) ?? 0) < 10_000) return;
  lastTouch.set(campaignId, Date.now());
  const state = await readState(campaignId);
  if (state) await writeState(campaignId, { ...state, lastUsedAt: Date.now() }).catch(() => {});
}

/** The running Chrome's DevTools port, or null if it is asleep. */
export async function localChromePort(campaignId: string): Promise<number | null> {
  const state = await readState(campaignId);
  return state?.port && (await cdpUp(state.port)) ? state.port : null;
}

/** The helper's tab map file (agent tab key → Chrome target id). */
export const localTabsFile = (campaignId: string) => tabsFile(campaignId);

export async function isLocalChromeRunning(campaignId: string): Promise<boolean> {
  const state = await readState(campaignId);
  return Boolean(state?.port && (await cdpUp(state.port)));
}

/** Closes the campaign's Chrome (the profile, and so its logins, is kept). */
export async function closeLocalChrome(campaignId: string): Promise<void> {
  const state = await readState(campaignId);
  if (!state) return;
  if (state.port && (await cdpUp(state.port))) {
    // Ask Chrome to quit cleanly (it saves cookies on the way out).
    try {
      const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${state.port}/json/version`)).json()) as { webSocketDebuggerUrl: string };
      await new Promise<void>((resolve) => {
        const ws = new WebSocket(webSocketDebuggerUrl);
        ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
        ws.onclose = () => resolve();
        ws.onerror = () => resolve();
        setTimeout(resolve, 3000);
      });
    } catch {}
  }
  if (alive(state.pid)) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      if (alive(state.pid)) process.kill(state.pid!);
    } catch {}
  }
  await writeState(campaignId, { port: null, pid: null, lastUsedAt: state.lastUsedAt });
}

/** Closes Chrome and deletes the campaign's profile (End campaign). */
export async function destroyLocalChrome(campaignId: string): Promise<void> {
  await closeLocalChrome(campaignId);
  await rm(dirOf(campaignId), { recursive: true, force: true });
}

/** Closes every campaign Chrome idle for longer than `idleMs`. Returns the campaigns it closed. */
export async function closeIdleLocalChromes(idleMs: number): Promise<string[]> {
  const entries = await readdir(/* turbopackIgnore: true */ DATA_DIR).catch(() => [] as string[]);
  const closed: string[] = [];
  for (const id of entries) {
    const state = await readState(id);
    if (!state?.port || Date.now() - state.lastUsedAt < idleMs) continue;
    await closeLocalChrome(id).catch(() => {});
    closed.push(id);
  }
  return closed;
}

/** Runs one helper command against the campaign's Chrome. Returns the helper's JSON line. */
export async function runLocalHelper(campaignId: string, port: number, command: unknown): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      /* turbopackIgnore: true */ 'python3',
      [/* turbopackIgnore: true */ HELPER, JSON.stringify(command)],
      { env: { ...process.env, POPPIT_CDP_PORT: String(port), POPPIT_TABS_FILE: tabsFile(campaignId) }, timeout: COMMAND_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (stdout.trim()) return resolve(stdout);
        resolve(JSON.stringify({ ok: false, error: `The browser helper failed: ${(stderr || error?.message || '').slice(-400)}` }));
      },
    );
  });
}
