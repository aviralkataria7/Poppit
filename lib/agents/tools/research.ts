import 'server-only';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { browserCommand, tabFor } from '@/lib/sandbox/browser';
import { currentLockHolder } from '@/lib/sandbox/lock';
import { saveResearch } from '@/lib/orchestration/store';
import { SOCIAL_PLATFORMS } from '@/lib/orchestration/types';
import { ctxOf } from '../context';
import { takeStep, withUpdates } from '../guidance';
import { reportStep, useSandbox } from '../sandbox-access';
import { browserReport, recordSource } from './browser';

// Research Agent tools:
//   platform_search  search a social platform (or Google/YouTube/the web) in the campaign browser
//   save_research    save findings with their sources to the database (users/{uid}/research)

const PLATFORMS = ['google', 'youtube', 'instagram', 'tiktok', 'x', 'linkedin', 'reddit', 'facebook', 'pinterest', 'web'] as const;

/** Where a search goes. Platforms that need an account say so, so the agent can ask for a login. */
function searchUrl(platform: (typeof PLATFORMS)[number], query: string): { url: string; note?: string } {
  const q = encodeURIComponent(query.trim());
  const bare = query.trim().replace(/^[@#]/, '');
  switch (platform) {
    case 'google':
      return { url: `https://www.google.com/search?q=${q}` };
    case 'youtube':
      return { url: `https://www.youtube.com/results?search_query=${q}` };
    case 'instagram':
      // Profiles and hashtags open directly; other searches go through Google (Instagram search needs a login).
      if (query.trim().startsWith('@')) return { url: `https://www.instagram.com/${encodeURIComponent(bare)}/` };
      if (query.trim().startsWith('#')) return { url: `https://www.instagram.com/explore/tags/${encodeURIComponent(bare)}/`, note: 'Hashtag pages usually need a login.' };
      return { url: `https://www.google.com/search?q=${encodeURIComponent(`site:instagram.com ${query}`)}` };
    case 'tiktok':
      if (query.trim().startsWith('@')) return { url: `https://www.tiktok.com/@${encodeURIComponent(bare)}` };
      return { url: `https://www.tiktok.com/search?q=${q}` };
    case 'x':
      return { url: `https://x.com/search?q=${q}&f=live`, note: 'X search needs a login.' };
    case 'linkedin':
      return { url: `https://www.linkedin.com/search/results/content/?keywords=${q}`, note: 'LinkedIn search needs a login.' };
    case 'reddit':
      return { url: `https://www.reddit.com/search/?q=${q}` };
    case 'facebook':
      return { url: `https://www.facebook.com/search/top?q=${q}`, note: 'Facebook search needs a login.' };
    case 'pinterest':
      return { url: `https://www.pinterest.com/search/pins/?q=${q}` };
    default:
      return { url: `https://www.bing.com/search?q=${q}` };
  }
}

export const platformSearchTool = tool({
  name: 'platform_search',
  description:
    'Search a specific platform in the campaign browser: web (Bing; best for general searches), youtube, instagram (@handle for a profile, #tag for a hashtag), tiktok, x, linkedin, reddit, facebook, pinterest, or google (often shows a human check, so prefer web). Use for live or in-depth research only, after your own knowledge. Returns the results page; then open or read what matters with the browser tool.',
  parameters: z.object({
    platform: z.enum(PLATFORMS),
    query: z.string().describe('What to search for. Instagram/TikTok: "@handle" opens a profile, "#tag" a hashtag.'),
  }),
  isEnabled: ({ runContext }) => (runContext.context as { browsing?: string } | undefined)?.browsing !== 'off',
  timeoutMs: 150_000,
  execute: async ({ platform, query }, runContext) => {
    const ctx = ctxOf(runContext);
    if (ctx.browsing === 'off') return withUpdates(ctx, 'Browsing is off for this task. Finish from your own knowledge.');
    const over = takeStep(ctx);
    if (over) return over;
    const target = searchUrl(platform, query);
    try {
      const sandbox = await useSandbox(ctx, `Searching ${platform} for "${query.slice(0, 50)}"`);
      const holder = ctx.campaignId ? await currentLockHolder(ctx.campaignId) : null;
      const result = await browserCommand(sandbox, { action: 'open', tab: tabFor(ctx.agentType, ctx.taskId), url: target.url, focus: holder?.kind !== 'user' });
      recordSource(ctx, result);
      const hint =
        result.problems?.some((p) => p.startsWith('captcha')) && platform === 'google'
          ? '\n\nGoogle is showing a human check: try platform "web" (Bing) instead, or ask the user to solve it.'
          : target.note && result.login_required
            ? `\n\n${target.note} Ask the user to log in (request_user_action) if this platform matters for the task, or use another source.`
            : '';
      return withUpdates(ctx, `${browserReport(result)}${hint}`);
    } catch (error) {
      return withUpdates(ctx, `FAILED: the browser is not available right now (${error instanceof Error ? error.message : String(error)}). Continue from your own knowledge and say so.`);
    }
  },
});

export const saveResearchTool = tool({
  name: 'save_research',
  description:
    'Save research findings to the database so the team and the user can find them later: a title, a short summary, the key findings, the sources (URLs), the platform and tags. Save each distinct topic once; then call report_result.',
  parameters: z.object({
    title: z.string().describe('e.g. "Competitor content: Gymshark on Instagram (Nov 2026)".'),
    summary: z.string().describe('Two or three sentences with the main takeaway.'),
    findings: z.array(z.string()).describe('Key findings, one per item, with numbers only if you saw them.'),
    platform: z.enum(SOCIAL_PLATFORMS).nullable(),
    sources: z.array(z.object({ url: z.string(), title: z.string().nullable() })).describe('Pages the findings come from. Empty if from your own knowledge.'),
    tags: z.array(z.string()).describe('A few keywords, e.g. ["competitors", "reels", "fitness"].'),
  }),
  execute: async (args, runContext) => {
    const ctx = ctxOf(runContext);
    await reportStep(ctx, `Saving research: ${args.title.slice(0, 60)}`);
    try {
      const id = await saveResearch(ctx.uid, { campaignId: ctx.campaignId, planId: ctx.planId, taskId: ctx.taskId, runId: ctx.runId }, {
        title: args.title.slice(0, 200),
        summary: args.summary,
        findings: args.findings.slice(0, 40),
        platform: args.platform,
        sources: args.sources.filter((s) => /^https?:\/\//.test(s.url)).slice(0, 30),
        tags: args.tags.slice(0, 12),
      });
      ctx.researchIds.push(id);
      for (const s of args.sources) if (/^https?:\/\//.test(s.url) && !ctx.sources.some((x) => x.url === s.url)) ctx.sources.push(s);
      return withUpdates(ctx, `Saved research "${args.title}" (id ${id}).`);
    } catch (error) {
      return withUpdates(ctx, `Saving failed: ${error instanceof Error ? error.message : String(error)}. Include the findings in report_result instead.`);
    }
  },
});
