import 'server-only';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Sandbox } from '@e2b/desktop';

// Google Chrome inside the campaign's E2B sandbox (BROWSER_PROVIDER=e2b; the default local Chrome
// is lib/sandbox/local-chrome.ts, and lib/sandbox/computer.ts picks between them), driven over the Chrome DevTools Protocol by a small
// helper script (lib/sandbox/assets/poppit_browser.py, standard-library Python) that is uploaded
// into the sandbox. Agents act on pages by URL, visible text and selectors instead of screen
// coordinates, which is far more reliable than clicking pixels, and every result reports the URL,
// title and any problem (not found, login wall, captcha) so the agent can correct itself.
//
// Each agent run gets its own tab in one shared Chrome profile, so several agents can browse at
// once and logins the user makes carry over to every agent. The window is visible in the sandbox's
// live stream, so the user can watch and take over for logins.

const CDP_PORT = 9222;
const REMOTE_DIR = '/home/user/.poppit';
const REMOTE_SCRIPT = `${REMOTE_DIR}/poppit_browser.py`;
const PROFILE_DIR = '/home/user/.config/poppit-chrome';
const START_TIMEOUT_MS = 25_000;
/** A sandbox checked recently is assumed ready (per process). */
const READY_TTL_MS = 60_000;

let helper: { source: string; hash: string } | null = null;
function helperScript() {
  if (!helper) {
    const source = readFileSync(path.join(process.cwd(), 'lib/sandbox/assets/poppit_browser.py'), 'utf8');
    helper = { source, hash: createHash('sha256').update(source).digest('hex').slice(0, 16) };
  }
  return helper;
}

const readyAt = new Map<string, number>();
const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

async function run(sandbox: Sandbox, cmd: string, timeoutMs = 30_000) {
  try {
    const res = await sandbox.commands.run(cmd, { timeoutMs });
    return { ok: true, stdout: res.stdout, stderr: res.stderr };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, stdout: e.stdout ?? '', stderr: e.stderr ?? e.message ?? String(error) };
  }
}

async function chromeUp(sandbox: Sandbox) {
  const res = await run(sandbox, `curl -s -m 2 http://127.0.0.1:${CDP_PORT}/json/version`, 10_000);
  return res.stdout.includes('Browser');
}

/** Installs the helper (if missing or outdated) and starts Chrome (if not running). */
export async function ensureBrowser(sandbox: Sandbox): Promise<void> {
  if (Date.now() - (readyAt.get(sandbox.sandboxId) ?? 0) < READY_TTL_MS) return;
  const { source, hash } = helperScript();

  const installed = await run(sandbox, `cat ${REMOTE_DIR}/version 2>/dev/null`);
  if (installed.stdout.trim() !== hash) {
    await sandbox.files.write(REMOTE_SCRIPT, source);
    await sandbox.files.write(`${REMOTE_DIR}/version`, hash);
  }

  if (!(await chromeUp(sandbox))) {
    await sandbox.commands.run(
      [
        'google-chrome-stable',
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${PROFILE_DIR}`,
        '--no-first-run',
        '--no-default-browser-check',
        // No keyring prompt on the desktop; logins are kept in the profile.
        '--password-store=basic',
        '--disable-features=Translate,InfiniteSessionRestore',
        '--start-maximized',
        'about:blank',
        '>/tmp/poppit-chrome.log 2>&1',
      ].join(' '),
      { background: true, envs: { DISPLAY: ':0' } },
    );
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (!(await chromeUp(sandbox))) {
      if (Date.now() > deadline) {
        const log = await run(sandbox, 'tail -n 20 /tmp/poppit-chrome.log');
        throw new Error(`Chrome did not start in the sandbox. ${log.stdout.slice(-500)}`);
      }
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  readyAt.set(sandbox.sandboxId, Date.now());
}

export type BrowserCommand = {
  action: 'open' | 'search' | 'read' | 'click' | 'type' | 'press' | 'scroll' | 'back' | 'screenshot' | 'focus' | 'close' | 'status';
  /** The agent's tab key. */
  tab: string;
  url?: string | null;
  text?: string | null;
  selector?: string | null;
  value?: string | null;
  offset?: number | null;
  direction?: 'up' | 'down' | null;
  amount?: number | null;
  submit?: boolean | null;
  engine?: 'bing' | 'google' | 'duckduckgo' | null;
  /** Bring the tab to the front of the visible window (off while the user is using the computer). */
  focus?: boolean;
};

export type BrowserResult = {
  ok: boolean;
  url?: string;
  title?: string;
  http_status?: number | null;
  login_required?: boolean;
  problems?: string[];
  text?: string;
  text_offset?: number;
  text_total?: number;
  more_text?: boolean;
  links?: { text: string; href: string }[];
  fields?: { tag: string; type: string | null; name: string | null; label: string | null }[];
  clicked?: string | boolean;
  screenshot?: string;
  error?: string;
};

/** Runs one browser command in an E2B sandbox. Never throws for page problems; they come back as data. */
export async function e2bBrowserCommand(sandbox: Sandbox, cmd: BrowserCommand): Promise<BrowserResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await ensureBrowser(sandbox);
    const res = await run(sandbox, `python3 ${REMOTE_SCRIPT} ${quote(JSON.stringify(cmd))}`, 120_000);
    let parsed: BrowserResult;
    try {
      parsed = JSON.parse(res.stdout.trim().split('\n').pop() || '{}');
    } catch {
      parsed = { ok: false, error: `The browser helper failed: ${(res.stderr || res.stdout).slice(-400)}` };
    }
    // Chrome was closed (e.g. by the user): start it again once.
    if (parsed.error === 'browser_not_running' && attempt === 0) {
      readyAt.delete(sandbox.sandboxId);
      continue;
    }
    return parsed;
  }
  return { ok: false, error: 'The browser could not be started.' };
}

/** The tab an agent's task uses (stable across pauses, so the user logs in where the agent is). */
export const tabFor = (agentType: string, taskId: string) => `${agentType}-${taskId}`;
