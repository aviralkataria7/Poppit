import 'server-only';
import { tool } from '@openai/agents';
import { z } from 'zod';
import type { Sandbox } from '@e2b/desktop';
import { ctxOf } from '../context';
import { useSandbox } from '../sandbox-access';

// computer_action: drive the campaign's desktop sandbox. Actions that change the screen return a
// fresh screenshot, so the agent sees the result without spending a turn. Screenshots are shrunk
// to small JPEGs: they're stored in the run history, which is saved when a run pauses.

const ACTIONS = ['screenshot', 'click', 'double_click', 'type', 'press', 'scroll', 'open_url', 'run'] as const;
const SETTLE_MS = 1200;
const OPEN_SETTLE_MS = 4000;
const MAX_OUTPUT = 4000;

const params = z.object({
  action: z.enum(ACTIONS).describe('What to do.'),
  x: z.number().int().nullable().describe('click/double_click: x in screen pixels (screen is 1280×800).'),
  y: z.number().int().nullable().describe('click/double_click: y in screen pixels.'),
  text: z.string().nullable().describe('type: the text to type. press: a key or combo such as "enter" or "ctrl+l".'),
  direction: z.enum(['up', 'down']).nullable().describe('scroll: direction.'),
  amount: z.number().int().nullable().describe('scroll: how many notches (1–10).'),
  url: z.string().nullable().describe('open_url: the web address to open in the browser.'),
  command: z.string().nullable().describe('run: a shell command, run in /campaign. Use for files and downloads, not for typing into apps.'),
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A small JPEG of the screen as a data URL (falls back to the raw PNG if sharp is unavailable). */
async function screenshotDataUrl(sandbox: Sandbox): Promise<string> {
  const png = await sandbox.screenshot();
  try {
    const sharp = (await import('sharp')).default;
    const jpeg = await sharp(Buffer.from(png)).resize({ width: 1024 }).jpeg({ quality: 60 }).toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
  } catch {
    return `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
  }
}

const withScreen = async (sandbox: Sandbox, note: string) => [
  { type: 'text' as const, text: note },
  { type: 'image' as const, image: await screenshotDataUrl(sandbox), detail: 'auto' as const },
];

const describe = (a: z.infer<typeof params>) => {
  switch (a.action) {
    case 'open_url':
      return `Opening ${a.url ? safeHost(a.url) : 'a page'}`;
    case 'type':
      return 'Typing';
    case 'click':
    case 'double_click':
      return 'Clicking on the screen';
    case 'scroll':
      return `Scrolling ${a.direction ?? 'down'}`;
    case 'run':
      return 'Running a command';
    case 'press':
      return `Pressing ${a.text ?? 'a key'}`;
    default:
      return 'Looking at the screen';
  }
};

function safeHost(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return url.slice(0, 60);
  }
}

export const computerActionTool = tool({
  name: 'computer_action',
  description:
    'Use the campaign computer (a Linux desktop with a browser). Take a screenshot first to see the screen; click/type/scroll/open_url return a new screenshot. Never type passwords: use request_user_action for logins.',
  parameters: params,
  execute: async (args, runContext) => {
    const ctx = ctxOf(runContext);
    const sandbox = await useSandbox(ctx, describe(args));

    switch (args.action) {
      case 'screenshot':
        return withScreen(sandbox, 'Current screen:');
      case 'click':
      case 'double_click': {
        if (args.x === null || args.y === null) return 'click needs x and y.';
        if (args.action === 'click') await sandbox.leftClick(args.x, args.y);
        else await sandbox.doubleClick(args.x, args.y);
        await sleep(SETTLE_MS);
        return withScreen(sandbox, `Clicked at ${args.x},${args.y}.`);
      }
      case 'type': {
        if (!args.text) return 'type needs text.';
        await sandbox.write(args.text, { chunkSize: 50, delayInMs: 25 });
        await sleep(SETTLE_MS / 2);
        return withScreen(sandbox, 'Typed the text.');
      }
      case 'press': {
        if (!args.text) return 'press needs a key in text.';
        await sandbox.press(args.text.includes('+') ? args.text.split('+') : args.text);
        await sleep(SETTLE_MS);
        return withScreen(sandbox, `Pressed ${args.text}.`);
      }
      case 'scroll': {
        await sandbox.scroll(args.direction ?? 'down', Math.min(Math.max(args.amount ?? 3, 1), 10));
        await sleep(SETTLE_MS / 2);
        return withScreen(sandbox, 'Scrolled.');
      }
      case 'open_url': {
        if (!args.url || !/^https?:\/\//i.test(args.url)) return 'open_url needs a full http(s) URL.';
        await sandbox.open(args.url);
        await sleep(OPEN_SETTLE_MS);
        return withScreen(sandbox, `Opened ${args.url}.`);
      }
      case 'run': {
        if (!args.command) return 'run needs a command.';
        const res = await sandbox.commands.run(args.command, { cwd: '/campaign', timeoutMs: 120_000 }).catch((error: unknown) => {
          const e = error as { stdout?: string; stderr?: string; exitCode?: number; message?: string };
          return { stdout: e.stdout ?? '', stderr: e.stderr ?? e.message ?? String(error), exitCode: e.exitCode ?? 1 };
        });
        const out = `exit ${res.exitCode}\n${res.stdout}${res.stderr ? `\nstderr:\n${res.stderr}` : ''}`;
        return out.length > MAX_OUTPUT ? `${out.slice(0, MAX_OUTPUT)}\n…[truncated]` : out;
      }
    }
  },
});
