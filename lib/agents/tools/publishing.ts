import 'server-only';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { getPostingAccounts } from '@/lib/integrations/store';
import { zonedTimeToUtc } from '@/lib/orchestration/repeat';
import { getAiDraft, listCampaignPosts } from '@/lib/posts/store';
import { importDriveFile } from '@/lib/drive/import';
import { driveIdOf } from '@/lib/drive/links';
import { addDriveFile, listDriveFiles } from '@/lib/drive/files';
import { driveUrl } from '@/lib/drive/links';
import { isLocalRun, listLocalFolder, localFile } from '@/lib/local-media';
import { listLibrary, type LibraryItem } from '@/lib/media-library';
import { savePost } from '@/lib/posts/service';
import { DEFAULT_OPTIONS, POST_PLATFORMS, YOUTUBE_PRIVACY, type PostMedia } from '@/lib/posts/types';
import { nowWithOffset } from '@/lib/ai/agent-instructions';
import { ctxOf, type AgentTaskContext } from '../context';

// Scheduler Agent publishing tools. Posts are scheduled exactly as when the user schedules them on
// the Posts page (lib/posts/service.ts): saved to the database (visible on the Posts page) and
// published at their time to the user's connected YouTube and Instagram accounts.
//
//   list_social_accounts   the connected Instagram / YouTube accounts, and the time now
//   find_media             the user's uploaded videos and images (Media library), by name
//   schedule_post          schedule one post (one or more platforms) at a time, or as soon as possible
//   schedule_series        schedule many posts in one go, evenly spaced (e.g. one Reel every hour)
//
//   list_local_folder      the videos and images in a folder on the user's computer (local Poppit only)
//
// Media can be a URL, a Media library file name, or a Google Drive link (copied into the library
// first, since the platforms can't download from Drive). When Poppit runs on the user's computer,
// it can also be a file on that computer, and Drive videos stay in Drive: both are uploaded to the
// platform directly at publishing time (lib/social/publish.ts), with no copy in storage.

/** Whether the reference is a path or file:// URL on this computer. */
const isLocalRef = (ref: string) => /^(file:\/\/|\/|~\/)/.test(ref.trim().replace(/^["']/, ''));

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

/** A file name without folder, query or extension, lowercased ("Folder/A01_Clip.mp4" → "a01_clip"). */
function plainName(name: string): string {
  return (name.split(/[/\\]/).pop() ?? name)
    .replace(/\?.*$/, '')
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

/**
 * A stored file's name as the user knows it: ImageKit adds "_" and 9 random characters (which can
 * include "_" and "-") to every upload ("A01_stole_it_from_my_mother_Xh7Foy-i5.mp4" →
 * "a01_stole_it_from_my_mother"). Only for stored names and URLs: a name the user types has no
 * suffix, and stripping it would cut off the end ("…from_my_mother" → "…from").
 */
function storedName(name: string): string {
  return plainName(name).replace(/_[a-z0-9_]{9}$/, '');
}

/** The names a file the user refers to could have in the library: as typed, then without a suffix (if they copied the stored name). */
function wantedNames(ref: string): string[] {
  return /^https:\/\//.test(ref) ? [storedName(ref)] : [...new Set([plainName(ref), storedName(ref)])];
}

/** The campaign's library media whose name matches (newest first: re-uploads win). */
async function findMedia(uid: string, campaignId: string, name: string): Promise<LibraryItem | null> {
  const items = await listLibrary(uid, campaignId).catch(() => [] as LibraryItem[]);
  for (const wanted of wantedNames(name)) {
    const found = wanted && items.find((m) => storedName(m.name) === wanted);
    if (found) return found;
  }
  return null;
}

export const findMediaTool = tool({
  name: 'find_media',
  description:
    "Find the user's uploaded videos and images in this campaign's Media library, with their URLs for schedule_post's media_urls. Use it whenever a task names a file (e.g. \"A01_clip.mp4\") or says to post the user's video or image.",
  parameters: z.object({
    query: z.string().nullable().describe('Part of a file name to look for (e.g. "stole_it_from_my_mother"), or null to list the newest files.'),
    kind: z.enum(['video', 'image']).nullable().describe('Only videos or only images, or null for both.'),
  }),
  execute: async ({ query, kind }, runContext) => {
    const ctx = ctxOf(runContext);
    if (!ctx.campaignId) return 'This task has no campaign, so there is no Media library to search.';
    const items = await listLibrary(ctx.uid, ctx.campaignId).catch(() => [] as LibraryItem[]);
    const q = query ? plainName(query) : '';
    // One entry per file name: the newest upload of each.
    const seen = new Set<string>();
    const matches = items.filter((m) => {
      const key = storedName(m.name);
      if ((kind && m.kind !== kind) || (q && !key.includes(q)) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    // Google Drive files the user added but that aren't copied into the library yet.
    const drive = (await listDriveFiles(ctx.uid, ctx.campaignId).catch(() => [])).filter((f) => {
      const key = plainName(f.name);
      if (f.kind === 'audio' || (kind && f.kind !== kind) || (q && !key.includes(q)) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!matches.length && !drive.length)
      return `No ${kind ?? 'media'} in the Media library or the user's added Google Drive files${q ? ` matches "${query}"` : ''}. Skip that post and list it as missing in your report (the user can upload it on the Media page); schedule the others.`;
    const lines = [...matches.map((m) => `- ${m.kind} "${m.name}": ${m.url}`), ...drive.map((f) => `- ${f.kind} "${f.name}" (Google Drive; copied into the library when scheduled): ${f.url}`)];
    return `Media (newest first; use the URL in media_urls):\n${lines.slice(0, 120).join('\n')}${lines.length > 120 ? `\n(${lines.length - 120} more: narrow the query.)` : ''}`;
  },
});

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

type Target = { platform: (typeof POST_PLATFORMS)[number]; account_id: string | null };
type MediaRef = { url: string; kind: 'image' | 'video' };

/** A URL, a Media library file name or a Google Drive link → a stored file the platforms can download. */
async function resolveMedia(ctx: AgentTaskContext, campaignId: string, value: string): Promise<MediaRef | string> {
  const ref = value.trim();
  if (isLocalRef(ref)) {
    const file = await localFile(ref);
    if (file) return { url: file.url, kind: file.kind };
    return isLocalRun()
      ? `"${ref}" isn't a video or image in the user's home folder on this computer (check the path; list_local_folder shows a folder's files)`
      : `"${ref}" is a file on the user's computer, which hosted Poppit can't reach (upload it on the Media page or share it from Google Drive)`;
  }
  const driveId = driveIdOf(ref);
  if (driveId && isLocalRun()) {
    // Running on the user's computer: a Drive video stays in Drive and is uploaded at publishing time.
    try {
      const file = await addDriveFile(ctx.uid, campaignId, { fileId: driveId });
      if (file.kind === 'video') return { url: driveUrl(driveId), kind: 'video' };
    } catch (error) {
      return `"${ref}" couldn't be read from Google Drive: ${error instanceof Error ? error.message : 'unknown error'}`;
    }
  }
  if (driveId) {
    try {
      const copy = await importDriveFile(ctx.uid, campaignId, driveId);
      return { url: copy.url, kind: copy.kind };
    } catch (error) {
      return `"${ref}" couldn't be copied from Google Drive: ${error instanceof Error ? error.message : 'unknown error'}`;
    }
  }
  if (/^https:\/\//.test(ref)) {
    const known = (await listLibrary(ctx.uid, campaignId).catch(() => [] as LibraryItem[])).find((m) => m.url === ref);
    return { url: ref, kind: known?.kind ?? (VIDEO_EXT.test(ref) ? 'video' : 'image') };
  }
  const found = await findMedia(ctx.uid, campaignId, ref);
  return found ? { url: found.url, kind: found.kind } : `"${ref}" isn't a URL or a file in the Media library (find_media lists what's there)`;
}

type ScheduleInput = {
  targets: Target[];
  draftId: string | null;
  title: string | null;
  caption: string | null;
  hashtags: string[] | null;
  media: string[] | null;
  /** ms, or null for as soon as possible. */
  at: number | null;
  youtubePrivacy: (typeof YOUTUBE_PRIVACY)[number] | null;
};

/** Schedules one post. Returns a line for the agent: what was scheduled, or why not. */
async function scheduleOne(ctx: AgentTaskContext, input: ScheduleInput): Promise<{ ok: boolean; message: string }> {
  if (!ctx.campaignId) return { ok: false, message: "Couldn't schedule: this task has no campaign." };
  const campaignId = ctx.campaignId;
  const zone = ctx.timeZone ?? 'UTC';

  const draft = input.draftId ? await getAiDraft(ctx.uid, input.draftId) : null;
  if (input.draftId && !draft) return { ok: false, message: `Couldn't schedule: no draft with id ${input.draftId}.` };

  const resolved: MediaRef[] = [];
  for (const ref of (input.media ?? draft?.imageUrls ?? []).slice(0, 10)) {
    const r = await resolveMedia(ctx, campaignId, ref);
    if (typeof r === 'string') return { ok: false, message: `Couldn't schedule: ${r}.` };
    resolved.push(r);
  }
  if (!resolved.length) return { ok: false, message: "Couldn't schedule: no media. Instagram and YouTube posts need an image or a video (find_media lists the user's files)." };
  const media: PostMedia[] = resolved.map((m, i) => ({
    url: m.url,
    fileId: null,
    name: `${(input.title ?? draft?.title ?? 'post').slice(0, 60) || 'post'}-${i + 1}`,
    kind: m.kind,
    width: null,
    height: null,
    source: 'agent',
    originalUrl: null,
    transformation: null,
  }));

  const at = input.at ?? Date.now() + 2 * 60_000;
  if (at < Date.now() - 60_000) return { ok: false, message: "Couldn't schedule: that time is in the past. Pick a future time, or null for as soon as possible." };
  const local = localParts(Math.max(at, Date.now() + 2 * 60_000), zone);
  if (zonedTimeToUtc(local.date, local.time, zone) === null) return { ok: false, message: "Couldn't schedule: the time couldn't be converted to the user's time zone." };

  const caption = input.caption ?? draft?.body ?? '';
  const hashtags = (input.hashtags ?? draft?.hashtags ?? []).map((h) => h.trim().replace(/^#*/, '#').replace(/[^#\p{L}\p{N}_]/gu, '')).filter((h) => h.length > 1);
  const platforms = [...new Set(input.targets.map((t) => t.platform))];

  // Don't schedule the same post twice in one run.
  const key = `${platforms.join(',')}|${local.date} ${local.time}|${caption.slice(0, 80)}`;
  const already = ctx.scheduledPosts?.find((p) => p.key === key);
  if (already) return { ok: false, message: `Already scheduled in this run (post ${already.id}). Don't schedule it again.` };

  const body = {
    title: (input.title ?? draft?.title ?? '').trim().slice(0, 100),
    caption,
    hashtags: [...new Set(hashtags)].slice(0, 30),
    platforms,
    targets: input.targets.filter((t) => t.account_id).map((t) => ({ platform: t.platform, accountId: t.account_id! })),
    media,
    options: {
      youtube: { ...DEFAULT_OPTIONS.youtube, ...(input.youtubePrivacy ? { privacyStatus: input.youtubePrivacy } : {}) },
    },
    status: 'scheduled' as 'scheduled' | 'draft',
    schedule: { ...local, timeZone: zone },
    draftId: draft?.id ?? null,
  };
  const { connected, accounts: connectedAccounts } = await getPostingAccounts(ctx.uid);
  const allConnected = connected && platforms.every((p) => body.targets.some((t) => t.platform === p) && connectedAccounts.some((a) => a.platform === p));

  // Not connected yet: keep the post as a draft with its time, so the user schedules it in one click later.
  if (!allConnected) {
    const saved = await savePost(ctx.uid, { campaignId, source: 'ai', draftId: draft?.id ?? null, body: { ...body, status: 'draft' } });
    if (!saved.ok) return { ok: false, message: `Couldn't save the post: ${saved.error}` };
    ctx.scheduledPosts = [...(ctx.scheduledPosts ?? []), { id: saved.post.id, key }];
    return {
      ok: true,
      message: `Saved to the Posts page as a draft (post ${saved.post.id}) with the time ${local.date} ${local.time} (${zone}), NOT scheduled: no connected account for ${platforms.filter((p) => !connectedAccounts.some((a) => a.platform === p)).join(', ')}. Tell the user to connect it in Settings → Integrations, then open the post and press Schedule.`,
    };
  }

  const result = await savePost(ctx.uid, { campaignId, source: 'ai', draftId: draft?.id ?? null, body });
  if (!result.ok) return { ok: false, message: `Couldn't schedule: ${result.error}` };
  ctx.scheduledPosts = [...(ctx.scheduledPosts ?? []), { id: result.post.id, key }];
  const accounts = result.post.targets.map((t) => `${t.platform} ${t.label}`).join(', ');
  return { ok: true, message: `Scheduled and saved to the Posts page (post ${result.post.id}): ${accounts}, ${local.date} ${local.time} (${zone}).` };
}

const targetsSchema = z
  .array(z.object({ platform: z.enum(POST_PLATFORMS), account_id: z.string().nullable().describe('From list_social_accounts; null when that platform has no connected account.') }))
  .min(1)
  .describe('Where to post: one entry per platform.');
const mediaDescription = 'Image or video URLs (from find_media or the Creator Agent), Media library file names like "A01_clip.mp4", Google Drive file links, or (when list_local_folder works) full paths of files on the user\'s computer like "/Users/me/Videos/A01_clip.mp4".';

export const schedulePostTool = tool({
  name: 'schedule_post',
  description:
    "Schedule one post on the user's connected accounts. It's saved to the Posts page and published at its time. Use a teammate's draft with draft_id, or give the content directly. YouTube needs exactly one video; Instagram images (up to 10) or one video. For several posts spaced out in time, use schedule_series instead.",
  parameters: z.object({
    targets: targetsSchema,
    draft_id: z.string().nullable().describe("A teammate's saved draft to use (its text, hashtags and images fill anything you leave empty), or null."),
    title: z.string().nullable().describe('The post title only (required for YouTube), without the caption or hashtags.'),
    caption: z.string().nullable().describe('The post text, without the title line and without the hashtags.'),
    hashtags: z.array(z.string()).nullable().describe('e.g. ["#oatlatte", "#morningritual"].'),
    media_urls: z.array(z.string()).nullable().describe(`${mediaDescription} Null to use the draft's images.`),
    publish_at: z
      .string()
      .nullable()
      .describe('When to publish: ISO 8601 with the UTC offset (e.g. "2026-11-12T09:00:00-05:00"), or null for as soon as possible (a couple of minutes from now).'),
    youtube_privacy: z.enum(YOUTUBE_PRIVACY).nullable().describe('YouTube visibility, or null for public.'),
  }),
  timeoutMs: 10 * 60_000,
  execute: async (args, runContext) => {
    const at = args.publish_at ? parseTime(args.publish_at) : null;
    if (args.publish_at && at === null) return "Couldn't schedule: publish_at isn't valid ISO 8601. Include the UTC offset.";
    const r = await scheduleOne(ctxOf(runContext), {
      targets: args.targets,
      draftId: args.draft_id,
      title: args.title,
      caption: args.caption,
      hashtags: args.hashtags,
      media: args.media_urls,
      at,
      youtubePrivacy: args.youtube_privacy,
    });
    return r.message;
  },
});

/** How many posts one schedule_series call takes. */
const MAX_SERIES = 150;

export const scheduleSeriesTool = tool({
  name: 'schedule_series',
  description:
    'Schedule many posts in one call, evenly spaced: the first at start_at, then one every gap_minutes, in the order given (e.g. a batch of Reels, one every hour). Each post has its own media, title, caption and hashtags. Posts whose media is missing, or that are already scheduled or published in this campaign, are skipped (and listed) without shifting the others. Returns one line per post.',
  parameters: z.object({
    targets: targetsSchema,
    start_at: z.string().nullable().describe('When the first post goes out: ISO 8601 with the UTC offset, or null for as soon as possible.'),
    gap_minutes: z.number().int().min(5).max(7 * 24 * 60).describe('Minutes between posts (60 = one an hour).'),
    posts: z
      .array(
        z.object({
          media: z.array(z.string()).min(1).describe(mediaDescription),
          title: z.string().nullable().describe('The title only.'),
          caption: z.string().nullable().describe('The body text only: no title line, no hashtags.'),
          hashtags: z.array(z.string()).nullable(),
        }),
      )
      .min(1)
      .max(MAX_SERIES)
      .describe('The posts, in publishing order.'),
    youtube_privacy: z.enum(YOUTUBE_PRIVACY).nullable(),
  }),
  timeoutMs: 30 * 60_000,
  execute: async (args, runContext) => {
    const ctx = ctxOf(runContext);
    if (!ctx.campaignId) return "Couldn't schedule: this task has no campaign.";
    const start = args.start_at ? parseTime(args.start_at) : Date.now() + 2 * 60_000;
    if (start === null) return "Couldn't schedule: start_at isn't valid ISO 8601. Include the UTC offset.";

    // Media already used by a scheduled or published post in this campaign: don't post it twice.
    const existing = await listCampaignPosts(ctx.uid, ctx.campaignId).catch(() => []);
    const live = existing.filter((p) => p.status === 'scheduled' || p.status === 'publishing' || p.status === 'published');
    const posted = new Set(live.flatMap((p) => p.media.filter((m) => !isLocalRef(m.url)).map((m) => storedName(m.url))));
    // Files on the computer are matched by their exact path.
    const postedLocal = new Set(live.flatMap((p) => p.media.filter((m) => isLocalRef(m.url)).map((m) => m.url)));
    const isPosted = async (ref: string) => (isLocalRef(ref) ? postedLocal.has((await localFile(ref))?.url ?? '') : !driveIdOf(ref) && wantedNames(ref).some((n) => posted.has(n)));

    const lines: string[] = [];
    let slot = 0;
    let scheduled = 0;
    for (const [i, post] of args.posts.entries()) {
      const label = `${i + 1}. ${post.title ?? post.media[0]}`;
      let dup = false;
      for (const m of post.media) if (await isPosted(m)) dup = true;
      if (dup) {
        lines.push(`${label}: skipped, already scheduled or published in this campaign.`);
        continue;
      }
      const r = await scheduleOne(ctx, {
        targets: args.targets,
        draftId: null,
        title: post.title,
        caption: post.caption,
        hashtags: post.hashtags,
        media: post.media,
        at: start + slot * args.gap_minutes * 60_000,
        youtubePrivacy: args.youtube_privacy,
      });
      lines.push(`${label}: ${r.message}`);
      // Skipped posts don't leave a gap in the schedule.
      if (r.ok) {
        slot++;
        scheduled++;
        for (const m of post.media) {
          if (isLocalRef(m)) postedLocal.add((await localFile(m))?.url ?? m);
          else for (const n of wantedNames(m)) posted.add(n);
        }
      }
    }
    return `${scheduled} of ${args.posts.length} posts scheduled.\n${lines.join('\n')}`;
  },
});

export const listLocalFolderTool = tool({
  name: 'list_local_folder',
  description:
    "List the videos and images in a folder on the user's computer (works only when Poppit runs on that computer), with the full path of each to use as media. Use it when the task gives a folder path like \"/Users/me/Videos/Part 6\".",
  parameters: z.object({ folder: z.string().describe('The full folder path, e.g. "/Users/me/Videos/Part 6" or "~/Desktop/Reels".') }),
  execute: async ({ folder }) => {
    if (!isLocalRun()) return "Poppit isn't running on the user's computer, so it can't open folders there. Ask for the files on the Media page or as Google Drive links.";
    const files = await listLocalFolder(folder);
    if (!files) return `"${folder}" isn't a folder in the user's home folder on this computer. Check the path.`;
    if (!files.length) return `No videos or images in "${folder}".`;
    return `Files in "${folder}" (use the path as media):\n${files.slice(0, 200).map((f) => `- ${f.kind} "${f.name}" (${Math.round(f.size / 1e6)} MB): ${f.path}`).join('\n')}`;
  },
});
