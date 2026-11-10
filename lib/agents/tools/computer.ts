import 'server-only';
import { tool } from '@openai/agents';
import { z } from 'zod';
import type { Sandbox } from '@e2b/desktop';
import { ctxOf } from '../context';
import { takeStep, withUpdates } from '../guidance';
import { useSandbox, withDesktop } from '../sandbox-access';

// computer_action: the desktop itself (mouse, keyboard, shell). For web pages the `browser` tool is
// faster and far more reliable; this is for anything outside the browser, or a page element the
// browser tool can't reach. Mouse and keyboard actions hold the desktop briefly, so they never
// collide with another agent or with the user. Screen-changing actions return a fresh screenshot.

const ACTIONS = ['screenshot', 'click', 'double_click', 'type', 'press', 'scroll', 'run'] as const;
const SETTLE_MS = 1200;
const MAX_OUTPUT = 4000;

const params = z.object({
  action: z.enum(ACTIONS).describe('What to do on the desktop.'),
  x: z.number().int().nullable().describe('click/double_click: x in screen pixels (screen is 1280×800).'),
  y: z.number().int().nullable().describe('click/double_click: y in screen pixels.'),
  text: z.string().nullable().describe('type: the text to type. press: a key or combo such as "enter" or "ctrl+l".'),
  direction: z.enum(['up', 'down']).nullable().describe('scroll: direction.'),
  amount: z.number().int().nullable().describe('scroll: how many notches (1–10).'),
  command: z.string().nullable().describe('run: a shell command, run in /campaign (files, downloads, conversions).'),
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

const describe = (a: z.infer<typeof params>) =>
  ({ screenshot: 'Looking at the screen', click: 'Clicking on the screen', double_click: 'Clicking on the screen', type: 'Typing', press: `Pressing ${a.text ?? 'a key'}`, scroll: 'Scrolling', run: 'Running a command' })[a.action];

export const computerActionTool = tool({
  name: 'computer_action',
  description:
    'Use the campaign computer\'s desktop directly: screenshot, mouse, keyboard, shell. Prefer the browser tool for web pages. Never type passwords: use request_user_action for logins.',
  parameters: params,
  timeoutMs: 150_000,
  execute: async (args, runContext) => {
    const ctx = ctxOf(runContext);
    const over = takeStep(ctx);
    if (over) return over;

    try {
      const sandbox = await useSandbox(ctx, describe(args));

      if (args.action === 'run') {
        if (!args.command) return 'run needs a command.';
        const res = await sandbox.commands.run(args.command, { cwd: '/campaign', timeoutMs: 120_000 }).catch((error: unknown) => {
          const e = error as { stdout?: string; stderr?: string; exitCode?: number; message?: string };
          return { stdout: e.stdout ?? '', stderr: e.stderr ?? e.message ?? String(error), exitCode: e.exitCode ?? 1 };
        });
        const out = `exit ${res.exitCode}\n${res.stdout}${res.stderr ? `\nstderr:\n${res.stderr}` : ''}`;
        return withUpdates(ctx, out.length > MAX_OUTPUT ? `${out.slice(0, MAX_OUTPUT)}\n…[truncated]` : out);
      }

      const note = await withDesktop(ctx, async () => {
        switch (args.action) {
          case 'screenshot':
            return 'Current screen:';
          case 'click':
          case 'double_click':
            if (args.x === null || args.y === null) return 'click needs x and y.';
            if (args.action === 'click') await sandbox.leftClick(args.x, args.y);
            else await sandbox.doubleClick(args.x, args.y);
            await sleep(SETTLE_MS);
            return `Clicked at ${args.x},${args.y}.`;
          case 'type':
            if (!args.text) return 'type needs text.';
            await sandbox.write(args.text, { chunkSize: 50, delayInMs: 25 });
            await sleep(SETTLE_MS / 2);
            return 'Typed the text.';
          case 'press':
            if (!args.text) return 'press needs a key in text.';
            await sandbox.press(args.text.includes('+') ? args.text.split('+') : args.text);
            await sleep(SETTLE_MS);
            return `Pressed ${args.text}.`;
          case 'scroll':
            await sandbox.scroll(args.direction ?? 'down', Math.min(Math.max(args.amount ?? 3, 1), 10));
            await sleep(SETTLE_MS / 2);
            return 'Scrolled.';
        }
      });
      if (note === null) {
        return withUpdates(ctx, 'The desktop is busy (the user or another agent is using the mouse and keyboard). Use the browser tool, or try again in a moment.');
      }
      return [
        { type: 'text' as const, text: await withUpdates(ctx, `${note} Check the screenshot to confirm it worked before the next step.`) },
        { type: 'image' as const, image: await screenshotDataUrl(sandbox), detail: 'auto' as const },
      ];
    } catch (error) {
      return withUpdates(ctx, `FAILED: ${error instanceof Error ? error.message : String(error)}. Try a different approach.`);
    }
  },
});
