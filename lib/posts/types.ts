// Posts: content the user (or an AI agent) prepared for social platforms. Shared by the server and
// the browser, so no server code here.
//
//   posts/{postId}  { ownerId, campaignId, title, caption, hashtags, platforms, platform, media,
//                     status, scheduledAt, timeZone, scheduledLocal, source, draftId, createdAt, updatedAt }
//
// `platform` (the first platform) is kept for the Overview page, which reads one platform per post.
// Publishing comes later: a scheduled post waits with status "scheduled".

export const POST_PLATFORMS = ['instagram', 'youtube'] as const;
export type PostPlatform = (typeof POST_PLATFORMS)[number];

export type PostStatus = 'draft' | 'scheduled' | 'published' | 'failed';

export type MediaSource = 'upload' | 'generated' | 'edited' | 'agent';

/** An image attached to a post, stored on ImageKit. */
export type PostMedia = {
  url: string;
  fileId: string | null;
  name: string;
  width: number | null;
  height: number | null;
  source: MediaSource;
  /** For edited images: the image it was made from, and the ImageKit transformation applied. */
  originalUrl: string | null;
  transformation: string | null;
};

export type Post = {
  id: string;
  ownerId: string;
  campaignId: string;
  title: string;
  caption: string;
  hashtags: string[];
  platforms: PostPlatform[];
  media: PostMedia[];
  status: PostStatus;
  /** When to publish (ms), for scheduled posts. */
  scheduledAt: number | null;
  timeZone: string | null;
  /** The date and time as the user picked them, in timeZone. */
  scheduledLocal: { date: string; time: string } | null;
  source: 'manual' | 'ai';
  /** The AI draft this post was made from, if any. */
  draftId: string | null;
  createdAt: number;
  updatedAt: number;
};

export const CAPTION_LIMITS: Record<PostPlatform, number> = { instagram: 2200, youtube: 5000 };
export const TITLE_LIMITS: Record<PostPlatform, number> = { instagram: 100, youtube: 100 };

export const isPostPlatform = (p: string): p is PostPlatform => (POST_PLATFORMS as readonly string[]).includes(p);

/** Posts can be edited (and rescheduled) until they are published. */
export const isEditable = (post: Pick<Post, 'status'>) => post.status === 'draft' || post.status === 'scheduled' || post.status === 'failed';
