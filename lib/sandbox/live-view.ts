import 'server-only';
import { readFile } from 'node:fs/promises';
import { ensureLocalChrome, isLocalChromeRunning, localChromePort, localTabsFile } from './local-chrome';

// The live screen of a campaign's local Chrome, for the Computer tab and "Login now": a screenshot
// of one tab (about twice a second, polled by the page) and the user's clicks, scrolling and typing
// sent back to that tab. Works whether Chrome shows a window or runs in the background, as long as
// the web app runs on the same machine as Chrome.

type Target = { id: string; type: string; url: string; title: string; webSocketDebuggerUrl?: string };

async function pages(port: number): Promise<Target[]> {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
  const all = (await res.json()) as Target[];
  return all.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
}

/** The tab to show: the agent's own tab (by its key), else the most recently used page. */
async function pickTarget(campaignId: string, port: number, tabKey?: string | null): Promise<Target | null> {
  const list = await pages(port);
  if (tabKey) {
    try {
      const tabs = JSON.parse(await readFile(localTabsFile(campaignId), 'utf8')) as Record<string, string>;
      const hit = list.find((t) => t.id === tabs[tabKey]);
      if (hit) return hit;
    } catch {}
  }
  // /json/list lists the most recently activated tabs first; skip empty tabs when there is a choice.
  return list.find((t) => t.url !== 'about:blank') ?? list[0] ?? null;
}

/** Sends CDP commands to one tab over a short-lived connection. */
async function withTab<T>(target: Target, fn: (send: (method: string, params?: object) => Promise<Record<string, unknown>>) => Promise<T>): Promise<T> {
  const ws = new WebSocket(target.webSocketDebuggerUrl!);
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('Could not connect to the browser tab.'));
    setTimeout(() => reject(new Error('The browser tab did not answer.')), 5000);
  });
  let next = 1;
  const waiting = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  ws.onmessage = (event) => {
    const msg = JSON.parse(String(event.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string } };
    if (msg.id && waiting.has(msg.id)) {
      const w = waiting.get(msg.id)!;
      waiting.delete(msg.id);
      if (msg.error) w.reject(new Error(msg.error.message));
      else w.resolve(msg.result ?? {});
    }
  };
  const send = (method: string, params: object = {}) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => waiting.has(id) && (waiting.delete(id), reject(new Error(`${method} timed out`))), 10_000);
    });
  try {
    return await fn(send);
  } finally {
    ws.close();
  }
}

export type Screen = { image: string; width: number; height: number; url: string; title: string };

/**
 * A screenshot of the tab (JPEG data URL) with its size in CSS pixels, for mapping clicks.
 * `wake: false` returns null instead of starting a sleeping browser.
 */
export async function captureScreen(campaignId: string, opts: { tab?: string | null; wake?: boolean } = {}): Promise<Screen | null> {
  if (!opts.wake && !(await isLocalChromeRunning(campaignId))) return null;
  const port = opts.wake ? (await ensureLocalChrome(campaignId)).port : await localChromePort(campaignId);
  if (!port) return null;
  const target = await pickTarget(campaignId, port, opts.tab);
  if (!target) return null;
  return withTab(target, async (send) => {
    const metrics = (await send('Page.getLayoutMetrics')) as { cssVisualViewport?: { clientWidth: number; clientHeight: number } };
    const shot = (await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 })) as { data: string };
    return {
      image: `data:image/jpeg;base64,${shot.data}`,
      width: Math.round(metrics.cssVisualViewport?.clientWidth ?? 1280),
      height: Math.round(metrics.cssVisualViewport?.clientHeight ?? 800),
      url: target.url,
      title: target.title,
    };
  });
}

export type ScreenInput =
  | { type: 'click'; x: number; y: number }
  | { type: 'scroll'; x: number; y: number; deltaY: number }
  | { type: 'text'; text: string }
  | { type: 'key'; key: 'Enter' | 'Backspace' | 'Tab' | 'Escape' | 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Delete' };

const KEYS: Record<string, { code: string; keyCode: number; text?: string }> = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Tab: { code: 'Tab', keyCode: 9 },
  Escape: { code: 'Escape', keyCode: 27 },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Delete: { code: 'Delete', keyCode: 46 },
};

/** Sends the user's input to the tab. Coordinates are CSS pixels of the captured screen. */
export async function sendInput(campaignId: string, tab: string | null, input: ScreenInput): Promise<void> {
  const port = await localChromePort(campaignId);
  if (!port) throw new Error('The browser is asleep.');
  const target = await pickTarget(campaignId, port, tab);
  if (!target) throw new Error('No browser tab is open.');
  await withTab(target, async (send) => {
    if (input.type === 'click') {
      const base = { x: input.x, y: input.y, button: 'left', clickCount: 1 };
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: input.x, y: input.y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base });
    } else if (input.type === 'scroll') {
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: input.x, y: input.y, deltaX: 0, deltaY: input.deltaY });
    } else if (input.type === 'text') {
      await send('Input.insertText', { text: input.text });
    } else {
      const k = KEYS[input.key];
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: input.key, code: k.code, windowsVirtualKeyCode: k.keyCode, ...(k.text ? { text: k.text } : {}) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: input.key, code: k.code, windowsVirtualKeyCode: k.keyCode });
    }
  });
}
