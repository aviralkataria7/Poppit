// Posts: content the user (or an AI agent) prepared for social platforms. Shared by the server and
// the browser, so no server code here.
//
//   posts/{postId}  { ownerId, campaignId, title, caption, hashtags, platforms, platform, targets,
//                     media, options, status, scheduledAt, timeZone, scheduledLocal, publishVersion,
//                     deliveries, publishedAt, error, source, draftId, createdAt, updatedAt }
//
// Posts publish to the user's own YouTube and Instagram accounts, connected directly in Settings →
// Integrations (lib/social). Each target is one connected account. At the post's time an Inngest
// job (lib/inngest/publish-posts.ts) publishes it through each platform's API, one `delivery` per
// account with the platform's post id and link.
// `publishVersion` changes whenever the post is (re)scheduled, so a job for an outdated version
// does nothing.
// `platform` (the first platform) is kept for the Overview page, which reads one platform per post.

export const POST_PLATFORMS = ['instagram', 'youtube'] as const;
export type PostPlatform = (typeof POST_PLATFORMS)[number];

export type PostStatus = 'draft' | 'scheduled' | 'publishing' | 'published' | 'failed';

export type MediaSource = 'upload' | 'generated' | 'edited' | 'agent';

/** An image or video attached to a post, stored on ImageKit. */
export type PostMedia = {
  url: string;
  fileId: string | null;
  name: string;
  /** Older posts have no kind: they are images. */
  kind?: 'image' | 'video';
  width: number | null;
  height: number | null;
  source: MediaSource;
  /** For edited images: the image it was made from, and the ImageKit transformation applied. */
  originalUrl: string | null;
  transformation: string | null;
};

export const isVideo = (m: Pick<PostMedia, 'kind'>) => m.kind === 'video';

/** One connected account the post goes to. */
export type PostTarget = { platform: PostPlatform; accountId: string; label: string };

export const YOUTUBE_PRIVACY = ['public', 'unlisted', 'private'] as const;

/** Platform posting options. */
export type PostOptions = {
  youtube: {
    privacyStatus: (typeof YOUTUBE_PRIVACY)[number];
    notifySubscribers: boolean;
    madeForKids: boolean;
  };
};

export const DEFAULT_OPTIONS: PostOptions = {
  youtube: { privacyStatus: 'public', notifySubscribers: true, madeForKids: false },
};

/** How publishing went on one platform/account. */
export type Delivery = {
  platform: PostPlatform;
  accountId: string;
  label: string;
  status: 'pending' | 'in-progress' | 'scheduled' | 'published' | 'failed';
  /** The platform's id for the published post (YouTube video id, Instagram media id). */
  externalId: string | null;
  publicUrl: string | null;
  error: string | null;
};

export type Post = {
  id: string;
  ownerId: string;
  campaignId: string;
  title: string;
  caption: string;
  hashtags: string[];
  platforms: PostPlatform[];
  targets: PostTarget[];
  media: PostMedia[];
  options: PostOptions;
  status: PostStatus;
  /** When to publish (ms), for scheduled posts. */
  scheduledAt: number | null;
  timeZone: string | null;
  /** The date and time as the user picked them, in timeZone. */
  scheduledLocal: { date: string; time: string } | null;
  publishVersion: number;
  deliveries: Delivery[];
  publishedAt: number | null;
  /** When the stored media was deleted after publishing (lib/posts/cleanup.ts). */
  mediaDeletedAt?: number | null;
  error: string | null;
  source: 'manual' | 'ai';
  /** The AI draft this post was made from, if any. */
  draftId: string | null;
  createdAt: number;
  updatedAt: number;
};

export const CAPTION_LIMITS: Record<PostPlatform, number> = { instagram: 2200, youtube: 5000 };
export const TITLE_LIMITS: Record<PostPlatform, number> = { instagram: 100, youtube: 100 };

export const isPostPlatform = (p: string): p is PostPlatform => (POST_PLATFORMS as readonly string[]).includes(p);

/** Posts can be edited (and rescheduled) until they are published (or while publishing). */
export const isEditable = (post: Pick<Post, 'status'>) => post.status === 'draft' || post.status === 'scheduled' || post.status === 'failed';

/**
 * What each platform needs before a post can be scheduled. Returns a problem to show, or null.
 * Shared by the composer (to guide the user) and the server (to enforce it).
 */
export function mediaProblem(platform: PostPlatform, media: Pick<PostMedia, 'kind'>[]): string | null {
  const videos = media.filter(isVideo).length;
  const images = media.length - videos;
  if (platform === 'youtube') {
    if (videos !== 1 || images > 0) return 'YouTube posts need exactly one video (YouTube is video and Shorts only).';
    return null;
  }
  if (media.length === 0) return 'Instagram posts need an image or a video.';
  if (videos > 0 && media.length > 1) return 'Instagram takes one video (a reel), or up to 10 images (a carousel).';
  return null;
}
