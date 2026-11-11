import 'server-only';
import { z } from 'zod';
import { zonedTimeToUtc } from '@/lib/orchestration/repeat';
import { getPostingAccounts } from '@/lib/integrations/store';
import {
  CAPTION_LIMITS,
  DEFAULT_OPTIONS,
  POST_PLATFORMS,
  TITLE_LIMITS,
  YOUTUBE_PRIVACY,
  mediaProblem,
  type PostMedia,
  type PostOptions,
  type PostPlatform,
  type PostTarget,
} from './types';

// Validation shared by creating (POST /api/posts) and editing (PATCH /api/posts/:id) a post.

const NAMES: Record<PostPlatform, string> = { instagram: 'Instagram', youtube: 'YouTube' };

const mediaSchema = z.object({
  url: z.string().url(),
  fileId: z.string().nullable(),
  name: z.string().max(200),
  kind: z.enum(['image', 'video']).optional(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  source: z.enum(['upload', 'generated', 'edited', 'agent']),
  originalUrl: z.string().url().nullable(),
  transformation: z.string().max(4000).nullable(),
});

const optionsSchema = z.object({
  youtube: z.object({ privacyStatus: z.enum(YOUTUBE_PRIVACY), notifySubscribers: z.boolean(), madeForKids: z.boolean() }),
});

export const postBodySchema = z.object({
  title: z.string().trim().max(150),
  caption: z.string().max(5000),
  hashtags: z.array(z.string().trim().regex(/^#?[\p{L}\p{N}_]{1,80}$/u)).max(30),
  platforms: z.array(z.enum(POST_PLATFORMS)).min(1).max(POST_PLATFORMS.length),
  /** The connected account for each platform. */
  targets: z.array(z.object({ platform: z.enum(POST_PLATFORMS), accountId: z.string().min(1).max(100) })).max(POST_PLATFORMS.length).default([]),
  media: z.array(mediaSchema).max(10),
  options: optionsSchema.optional(),
  status: z.enum(['scheduled', 'draft']),
  schedule: z.object({ date: z.string(), time: z.string(), timeZone: z.string().max(64) }).nullable(),
  draftId: z.string().regex(/^[A-Za-z0-9]{1,64}$/).nullable().optional(),
});

export type PostBody = z.infer<typeof postBodySchema>;

export type ValidPost = {
  title: string;
  caption: string;
  hashtags: string[];
  platforms: PostPlatform[];
  targets: PostTarget[];
  media: PostMedia[];
  options: PostOptions;
  status: 'scheduled' | 'draft';
  scheduledAt: number | null;
  timeZone: string | null;
  scheduledLocal: { date: string; time: string } | null;
};

/**
 * Checks the platform rules, the connected accounts and the schedule. Returns an error message,
 * or the cleaned-up post. Drafts can be saved without accounts or media; scheduling needs both.
 */
export async function validatePost(uid: string, body: PostBody): Promise<{ error: string } | { post: ValidPost }> {
  const platforms = [...new Set(body.platforms)];
  const tooLong = platforms.find((p) => body.caption.length > CAPTION_LIMITS[p]);
  if (tooLong) return { error: `The caption is too long for ${NAMES[tooLong]}.` };
  const titleTooLong = platforms.find((p) => body.title.length > TITLE_LIMITS[p]);
  if (titleTooLong) return { error: `The title is too long for ${NAMES[titleTooLong]} (${TITLE_LIMITS[titleTooLong]} characters max).` };

  // Each target must be one of the user's connected accounts, on a selected platform.
  const connection = await getPostingAccounts(uid);
  const targets: PostTarget[] = [];
  for (const platform of platforms) {
    const wanted = body.targets.find((t) => t.platform === platform);
    if (!wanted) continue;
    const account = connection.accounts.find((a) => a.id === wanted.accountId && a.platform === platform);
    if (!account) return { error: `That ${NAMES[platform]} account isn’t connected. Refresh your accounts in Settings → Integrations.` };
    targets.push({ platform, accountId: account.id, label: account.label });
  }

  let scheduledAt: number | null = null;
  if (body.status === 'scheduled') {
    if (!connection.connected) return { error: 'Connect YouTube or Instagram in Settings → Integrations before scheduling posts.' };
    const missing = platforms.find((p) => !targets.some((t) => t.platform === p));
    if (missing) return { error: `Pick the ${NAMES[missing]} account to post to.` };
    for (const p of platforms) {
      const problem = mediaProblem(p, body.media);
      if (problem) return { error: problem };
    }
    if (platforms.includes('youtube') && !body.title.trim()) return { error: 'YouTube needs a title.' };
    if (!body.schedule) return { error: 'Pick a date, time and time zone.' };
    scheduledAt = zonedTimeToUtc(body.schedule.date, body.schedule.time, body.schedule.timeZone);
    if (scheduledAt === null) return { error: 'That date, time or time zone isn’t valid.' };
    if (scheduledAt < Date.now() - 60_000) return { error: 'Pick a time in the future.' };
  }

  return {
    post: {
      title: body.title,
      caption: body.caption,
      hashtags: [...new Set(body.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)))],
      platforms,
      targets,
      media: body.media.map((m) => ({ ...m, kind: m.kind ?? 'image' })),
      options: body.options ?? DEFAULT_OPTIONS,
      status: body.status,
      scheduledAt,
      timeZone: body.schedule?.timeZone ?? null,
      scheduledLocal: body.schedule ? { date: body.schedule.date, time: body.schedule.time } : null,
    },
  };
}
