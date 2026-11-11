import 'server-only';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { tabFor, type BrowserResult } from '@/lib/sandbox/browser';
import { browserCommand } from '@/lib/sandbox/computer';
import { currentLockHolder } from '@/lib/sandbox/lock';
import { ctxOf } from '../context';
import { takeStep, withUpdates } from '../guidance';
import { useSandbox } from '../sandbox-access';

// browser: Google Chrome on the campaign computer, driven by URL, visible text and selectors.
// Each agent run has its own tab, so agents can browse at the same time, and the user's logins are
// shared. Results are compact page reports (URL, title, problems, text, links, fields) that the
// model reasons over; problems such as a wrong URL or a login wall say how to recover.

const ACTIONS = ['search', 'open', 'read', 'click', 'type', 'press', 'scroll', 'back', 'screenshot'] as const;

const params = z.object({
  action: z.enum(ACTIONS).describe(
    'search: web search (then open a result). open: go to a URL. read: the current page (use offset for more text). click: a link/button by its visible text or a CSS selector. type: fill a field (find it by label/placeholder text or selector), optionally submit. press: a key (Enter, Escape, Tab, PageDown…). scroll, back. screenshot: see the page.',
  ),
  url: z.string().nullable().describe('open: the full URL.'),
  query: z.string().nullable().describe('search: the search query. type: the text to enter. press: the key name.'),
  text: z.string().nullable().describe('click: the visible text of the link/button. type: the label or placeholder of the field.'),
  selector: z.string().nullable().describe('click/type: a CSS selector, when text is ambiguous.'),
  submit: z.boolean().nullable().describe('type: press Enter after typing.'),
  offset: z.number().int().nullable().describe('read: character offset for the next chunk of page text.'),
  direction: z.enum(['up', 'down']).nullable(),
  amount: z.number().int().nullable().describe('scroll: screens to scroll (1–5).'),
  engine: z.enum(['bing', 'google', 'duckduckgo']).nullable().describe('search: engine (default bing).'),
});

const describe = (a: z.infer<typeof params>) => {
  switch (a.action) {
    case 'search':
      return `Searching the web for "${(a.query ?? '').slice(0, 60)}"`;
    case 'open':
      try {
        return `Opening ${new URL(a.url ?? '').hostname}`;
      } catch {
        return 'Opening a page';
      }
    case 'click':
      return `Clicking "${(a.text ?? a.selector ?? '').slice(0, 40)}"`;
    case 'type':
      return 'Filling in a form';
    case 'read':
      return 'Reading the page';
    default:
      return `Browser: ${a.action}`;
  }
};

/** A compact, model-friendly report of a browser result (the screenshot is sent separately). */
function report(r: BrowserResult): string {
  const lines: string[] = [];
  lines.push(r.ok ? 'OK' : `FAILED: ${r.error ?? 'the action did not work'}`);
  if (r.url) lines.push(`URL: ${r.url}`);
  if (r.title) lines.push(`Title: ${r.title}`);
  if (r.http_status) lines.push(`HTTP status: ${r.http_status}`);
  if (r.clicked && typeof r.clicked === 'string') lines.push(`Clicked: ${r.clicked}`);
  if (r.problems?.length) lines.push(`PROBLEMS:\n${r.problems.map((p) => `- ${p}`).join('\n')}`);
  if (r.text) {
    lines.push(`Page text (${r.text_offset ?? 0}–${(r.text_offset ?? 0) + r.text.length} of ${r.text_total}${r.more_text ? '; use read with offset for more' : ''}):\n${r.text}`);
  }
  if (r.links?.length) lines.push(`Links:\n${r.links.slice(0, 40).map((l) => `- ${l.text} → ${l.href}`).join('\n')}`);
  if (r.fields?.length) lines.push(`Fields:\n${r.fields.map((f) => `- ${f.tag}${f.type ? `[${f.type}]` : ''} ${f.label ?? f.name ?? ''}`.trim()).join('\n')}`);
  if (!r.ok || r.problems?.length) {
    lines.push('Decide what to do next: fix the URL or try another approach (search, a different link), ask the user via request_user_action for logins/captchas, or move on to another source. Don\'t repeat the same failing action.');
  }
  return lines.join('\n\n');
}

/** Pages the agent actually read are kept as sources (saved with the task's result). */
export function recordSource(ctx: ReturnType<typeof ctxOf>, r: BrowserResult) {
  if (!r.ok || !r.url || !/^https?:\/\//.test(r.url) || r.login_required || r.problems?.length) return;
  if (/\/\/(www\.)?(bing|google|duckduckgo)\.[a-z.]+\/(search|html)/.test(r.url)) return; // result lists aren't sources
  if (!ctx.sources.some((s) => s.url === r.url)) ctx.sources.push({ url: r.url, title: r.title ?? null });
}

export { report as browserReport };

export const browserTool = tool({
  name: 'browser',
  description:
    "Browse the web in Chrome on the campaign computer, to get current information (trends, competitors' pages, live accounts, news). Search, open pages, read them, click by visible text, fill forms. Check each result's URL, title and PROBLEMS before the next step.",
  parameters: params,
  // Off when the task (or the user) says not to browse.
  isEnabled: ({ runContext }) => (runContext.context as { browsing?: string } | undefined)?.browsing !== 'off',
  timeoutMs: 150_000,
  execute: async (args, runContext) => {
    const ctx = ctxOf(runContext);
    if (ctx.browsing === 'off') return withUpdates(ctx, 'Browsing is off for this task. Finish from your own knowledge.');
    const over = takeStep(ctx);
    if (over) return over;

    try {
      const sandbox = await useSandbox(ctx, describe(args));
      // While the user is using the computer (e.g. logging in), work in the background tab.
      const holder = ctx.campaignId ? await currentLockHolder(ctx.campaignId) : null;
      const result = await browserCommand(sandbox, {
        action: args.action,
        tab: tabFor(ctx.agentType, ctx.taskId),
        url: args.url,
        value: args.query,
        text: args.text,
        selector: args.selector,
        submit: args.submit,
        offset: args.offset,
        direction: args.direction,
        amount: args.amount,
        engine: args.engine,
        focus: holder?.kind !== 'user',
      });

      recordSource(ctx, result);
      const text = await withUpdates(ctx, report(result));
      if (result.screenshot) {
        return [
          { type: 'text' as const, text },
          { type: 'image' as const, image: `data:image/jpeg;base64,${result.screenshot}`, detail: 'auto' as const },
        ];
      }
      return text;
    } catch (error) {
      return withUpdates(ctx, `FAILED: the browser is not available right now (${error instanceof Error ? error.message : String(error)}). Try once more; if it keeps failing, finish from your own knowledge and say so in report_result.`);
    }
  },
});
