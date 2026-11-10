import 'server-only';
import { z } from 'zod';
import { zonedTimeToUtc } from '@/lib/orchestration/repeat';
import { CAPTION_LIMITS, POST_PLATFORMS, type PostMedia, type PostPlatform } from './types';

// Validation shared by creating (POST /api/posts) and editing (PATCH /api/posts/:id) a post.

const mediaSchema = z.object({
  url: z.string().url(),
  fileId: z.string().nullable(),
  name: z.string().max(200),
  width: z.number().nullable(),
  height: z.number().nullable(),
  source: z.enum(['upload', 'generated', 'edited', 'agent']),
  originalUrl: z.string().url().nullable(),
  transformation: z.string().max(4000).nullable(),
});

export const postBodySchema = z.object({
  title: z.string().trim().max(150),
  caption: z.string().max(5000),
  hashtags: z.array(z.string().trim().regex(/^#?[\p{L}\p{N}_]{1,80}$/u)).max(30),
  platforms: z.array(z.enum(POST_PLATFORMS)).min(1).max(POST_PLATFORMS.length),
  media: z.array(mediaSchema).max(10),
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
  media: PostMedia[];
  status: 'scheduled' | 'draft';
  scheduledAt: number | null;
  timeZone: string | null;
  scheduledLocal: { date: string; time: string } | null;
};

/** Checks the platform rules and the schedule. Returns an error message, or the cleaned-up post. */
export function validatePost(body: PostBody): { error: string } | { post: ValidPost } {
  const tooLong = body.platforms.find((p) => body.caption.length > CAPTION_LIMITS[p]);
  if (tooLong) return { error: `The caption is too long for ${tooLong === 'youtube' ? 'YouTube' : 'Instagram'}.` };

  let scheduledAt: number | null = null;
  if (body.status === 'scheduled') {
    if (!body.caption.trim() && body.media.length === 0) return { error: 'Add a caption or an image before scheduling.' };
    if (body.platforms.includes('youtube') && !body.title.trim()) return { error: 'YouTube needs a title.' };
    if (body.platforms.includes('instagram') && body.media.length === 0) return { error: 'Instagram posts need an image.' };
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
      platforms: [...new Set(body.platforms)],
      media: body.media,
      status: body.status,
      scheduledAt,
      timeZone: body.schedule?.timeZone ?? null,
      scheduledLocal: body.schedule ? { date: body.schedule.date, time: body.schedule.time } : null,
    },
  };
}
