import 'server-only';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { getPostingAccounts } from '@/lib/integrations/store';
import { zonedTimeToUtc } from '@/lib/orchestration/repeat';
import { getAiDraft } from '@/lib/posts/store';
import { savePost } from '@/lib/posts/service';
import { DEFAULT_OPTIONS, POST_PLATFORMS, YOUTUBE_PRIVACY, type PostMedia } from '@/lib/posts/types';
import { nowWithOffset } from '@/lib/ai/agent-instructions';
import { ctxOf } from '../context';

// Scheduler Agent publishing tools. Posts are scheduled exactly as when the user schedules them on
// the Posts page (lib/posts/service.ts): saved to the database (visible on the Posts page) and
// published at their time to the user's connected YouTube and Instagram accounts.
//
//   list_social_accounts   the connected Instagram / YouTube accounts, and the time now
//   schedule_post          schedule one post (one or more platforms) at a time, or as soon as possible

const VIDEO_EXT = /\.(mp4|mov|webm|m4v)(\?|$)/i;

/** "2026-11-12T09:00:00-05:00" → ms. The model is told to always include the offset. */
function parseTime(value: string): number | null {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** Date and time in a zone, for the post's schedule fields ("2026-11-12", "09:00"). */
function localParts(ms: number, timeZone: string): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export const listSocialAccountsTool = tool({
  name: 'list_social_accounts',
  description: "List the user's connected social accounts you can schedule posts to (Instagram, YouTube), with their ids, and the current time in the user's time zone. Call this before schedule_post.",
  parameters: z.object({}),
  execute: async (_args, runContext) => {
    const ctx = ctxOf(runContext);
    const zone = ctx.timeZone ?? 'UTC';
    const { connected, accounts } = await getPostingAccounts(ctx.uid);
    const now = `Now: ${nowWithOffset(zone)}.`;
    if (!connected) return `${now}\nNo YouTube or Instagram account is connected yet. Still call schedule_post (account_id null): the post is saved to the Posts page as a draft with the requested time, ready to schedule once the user connects the account in Settings → Integrations. Don't ask the user.`;
    return `${now}\nConnected accounts:\n${accounts.map((a) => `- ${a.platform}: ${a.label} (account_id ${a.id})`).join('\n')}`;
  },
});

export const schedulePostTool = tool({
  name: 'schedule_post',
  description:
    "Schedule one post on the user's connected accounts. It's saved to the Posts page and published at its time. One call per post (it can go to several platforms at once). Use a teammate's draft with draft_id, or give the content directly. YouTube needs exactly one video; Instagram images (up to 10) or one video.",
  parameters: z.object({
    targets: z
      .array(z.object({ platform: z.enum(POST_PLATFORMS), account_id: z.string().nullable().describe('From list_social_accounts; null when that platform has no connected account.') }))
      .min(1)
      .describe('Where to post: one entry per platform.'),
    draft_id: z.string().nullable().describe("A teammate's saved draft to use (its text, hashtags and images fill anything you leave empty), or null."),
    title: z.string().nullable().describe('Required for YouTube (the video title); optional otherwise.'),
    caption: z.string().nullable().describe('The post text, without the hashtags.'),
    hashtags: z.array(z.string()).nullable().describe('e.g. ["#oatlatte", "#morningritual"].'),
    media_urls: z.array(z.string()).nullable().describe("Public image or video URLs (the Creator Agent's images). Null to use the draft's images."),
    publish_at: z
      .string()
      .nullable()
      .describe('When to publish: ISO 8601 with the UTC offset (e.g. "2026-11-12T09:00:00-05:00"), or null for as soon as possible (a couple of minutes from now).'),
    youtube_privacy: z.enum(YOUTUBE_PRIVACY).nullable().describe('YouTube visibility, or null for public.'),
  }),
  execute: async (args, runContext) => {
    const ctx = ctxOf(runContext);
    if (!ctx.campaignId) return "Couldn't schedule: this task has no campaign.";
    const zone = ctx.timeZone ?? 'UTC';

    const draft = args.draft_id ? await getAiDraft(ctx.uid, args.draft_id) : null;
    if (args.draft_id && !draft) return `Couldn't schedule: no draft with id ${args.draft_id}.`;

    const urls = (args.media_urls ?? draft?.imageUrls ?? []).filter((u) => /^https:\/\//.test(u)).slice(0, 10);
    const media: PostMedia[] = urls.map((url, i) => ({
      url,
      fileId: null,
      name: `${(args.title ?? draft?.title ?? 'post').slice(0, 60) || 'post'}-${i + 1}`,
      kind: VIDEO_EXT.test(url) ? 'video' : 'image',
      width: null,
      height: null,
      source: 'agent',
      originalUrl: null,
      transformation: null,
    }));

    // As soon as possible = a couple of minutes from now.
    const at = args.publish_at ? parseTime(args.publish_at) : Date.now() + 2 * 60_000;
    if (at === null) return "Couldn't schedule: publish_at isn't valid ISO 8601. Include the UTC offset.";
    if (at < Date.now() - 60_000) return "Couldn't schedule: that time is in the past. Pick a future time, or null for as soon as possible.";
    const local = localParts(Math.max(at, Date.now() + 2 * 60_000), zone);
    if (zonedTimeToUtc(local.date, local.time, zone) === null) return "Couldn't schedule: the time couldn't be converted to the user's time zone.";

    const caption = args.caption ?? draft?.body ?? '';
    const hashtags = (args.hashtags ?? draft?.hashtags ?? []).map((h) => h.trim().replace(/^#*/, '#').replace(/[^#\p{L}\p{N}_]/gu, '')).filter((h) => h.length > 1);
    const platforms = [...new Set(args.targets.map((t) => t.platform))];

    // Don't schedule the same post twice in one run.
    const key = `${platforms.join(',')}|${local.date} ${local.time}|${caption.slice(0, 80)}`;
    const already = ctx.scheduledPosts?.find((p) => p.key === key);
    if (already) return `Already scheduled in this run (post ${already.id}). Don't schedule it again.`;

    const body = {
        title: (args.title ?? draft?.title ?? '').trim().slice(0, 100),
        caption,
        hashtags: [...new Set(hashtags)].slice(0, 30),
        platforms,
        targets: args.targets.filter((t) => t.account_id).map((t) => ({ platform: t.platform, accountId: t.account_id! })),
        media,
        options: {
          youtube: { ...DEFAULT_OPTIONS.youtube, ...(args.youtube_privacy ? { privacyStatus: args.youtube_privacy } : {}) },
        },
        status: 'scheduled' as 'scheduled' | 'draft',
        schedule: { ...local, timeZone: zone },
        draftId: draft?.id ?? null,
    };
    const { connected, accounts: connectedAccounts } = await getPostingAccounts(ctx.uid);
    const allConnected = connected && platforms.every((p) => body.targets.some((t) => t.platform === p) && connectedAccounts.some((a) => a.platform === p));

    // Not connected yet: keep the post as a draft with its time, so the user schedules it in one click later.
    if (!allConnected) {
      const saved = await savePost(ctx.uid, { campaignId: ctx.campaignId, source: 'ai', draftId: draft?.id ?? null, body: { ...body, status: 'draft' } });
      if (!saved.ok) return `Couldn't save the post: ${saved.error}`;
      ctx.scheduledPosts = [...(ctx.scheduledPosts ?? []), { id: saved.post.id, key }];
      return `Saved to the Posts page as a draft (post ${saved.post.id}) with the time ${local.date} ${local.time} (${zone}), NOT scheduled: no connected account for ${platforms.filter((p) => !connectedAccounts.some((a) => a.platform === p)).join(', ')}. Tell the user to connect it in Settings → Integrations, then open the post and press Schedule.`;
    }

    const result = await savePost(ctx.uid, { campaignId: ctx.campaignId, source: 'ai', draftId: draft?.id ?? null, body });
    if (!result.ok) return `Couldn't schedule: ${result.error}`;

    ctx.scheduledPosts = [...(ctx.scheduledPosts ?? []), { id: result.post.id, key }];
    const accounts = result.post.targets.map((t) => `${t.platform} ${t.label}`).join(', ');
    return `Scheduled and saved to the Posts page (post ${result.post.id}): ${accounts}, ${local.date} ${local.time} (${zone}).`;
  },
});
