import { z } from 'zod';

// The Video Editor's storyboard: what the AI decides (story, words, images, pacing). The video
// itself is built by our templates (./compose.ts) and rendered with Hyperframes (./render.ts),
// so the AI never writes code. Adapted from the /brag recipe (MIT, Shunit Haviv Hakimi):
// hook → reveal → 2–3 highlights → punchline, 15–25 seconds, readable, specific, shows the product.

export const VIDEO_FORMATS = ['vertical', 'square', 'landscape'] as const;
export type VideoFormat = (typeof VIDEO_FORMATS)[number];
export const FORMAT_SIZE: Record<VideoFormat, { width: number; height: number }> = {
  vertical: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
  landscape: { width: 1920, height: 1080 },
};

export const VIDEO_TONES = ['default', 'polished', 'app-store', 'cinematic', 'chaotic', 'deadpan', 'yc-parody'] as const;
export type VideoTone = (typeof VIDEO_TONES)[number];

/** Background music (CC BY 4.0, Sascha Ende). Keys are short names for the AI. */
export const MUSIC_TRACKS = {
  upbeat: { file: 'happy-beats-business-moves-vol-10-by-ende-dot-app', label: 'Upbeat, 110 bpm' },
  bright: { file: 'happy-beats-business-moves-vol-11-by-ende-dot-app', label: 'Bright and bouncy, 115 bpm' },
  driving: { file: 'happy-beats-business-moves-vol-9-by-ende-dot-app', label: 'Driving, 115 bpm' },
  smooth: { file: 'happy-beats-business-moves-vol-12-by-ende-dot-app', label: 'Smooth, builds slowly, 110 bpm' },
  energetic: { file: 'happy-beats-business-moves-vol-1-by-ende-dot-app', label: 'Energetic, 120 bpm' },
} as const;
export type MusicKey = keyof typeof MUSIC_TRACKS;
export const MUSIC_KEYS = Object.keys(MUSIC_TRACKS) as MusicKey[];
export const MUSIC_CREDIT = 'Music: Sascha Ende, ende.app (CC BY 4.0)';

export const SCENE_TYPES = ['hook', 'image', 'clip', 'features', 'stat', 'outro'] as const;
export type SceneType = (typeof SCENE_TYPES)[number];

/**
 * One scene. Flat (every field present, unused ones null) so every model can fill it reliably.
 *   hook      headline (+ text)              big opening line, on screen from frame 0
 *   image     image_url (+ headline / text)  the product, a screenshot or a visual, slowly pushing in
 *   clip      video_url (+ headline)         a piece of the user's own video, full frame (muted)
 *   features  headline + items (2–3)         feature cards, one after another
 *   stat      value + headline               a number that counts up, with its label
 *   outro     headline + text (CTA)          logo, line and call to action
 */
export const sceneSchema = z.object({
  type: z.enum(SCENE_TYPES),
  duration: z.number().describe('Seconds on screen, 1.5–6. A short label needs ~1s to read, a sentence ~0.3s per word.'),
  headline: z.string().nullable().describe('hook/image/features/stat/outro: the main line. Max ~6 words (vertical), no generic slogans.'),
  text: z.string().nullable().describe('hook: optional sub-line. image: optional caption. outro: the call to action (e.g. "Try it free at akmg.com").'),
  image_url: z.string().nullable().describe('image: a public https image URL (brand logo, product shot, screenshot, or one from generate_image). Null otherwise.'),
  video_url: z.string().nullable().describe('clip: an https video URL the user attached or uploaded (from list_campaign_media). Null otherwise.'),
  clip_start: z.number().nullable().describe('clip: where to start in the source video, in seconds (0 = the beginning). Null otherwise.'),
  items: z.array(z.string()).nullable().describe('features: 2–3 short items, each "Title: one short line". Null otherwise.'),
  value: z.string().nullable().describe('stat: the number, e.g. "32h" or "98%" or "10,000+". Null otherwise.'),
});
export type Scene = z.infer<typeof sceneSchema>;

export const storyboardSchema = z.object({
  title: z.string().describe('A short name for the video, e.g. "AKMG launch".'),
  format: z.enum(VIDEO_FORMATS).describe('vertical (9:16) for Reels/Shorts (default), square (1:1) for the feed, landscape (16:9) for YouTube.'),
  tone: z.enum(VIDEO_TONES).describe('default playful-clean; polished serious-elegant; app-store smooth feature cards; cinematic dramatic; chaotic fast-loud; deadpan dry; yc-parody fake-serious startup.'),
  music_url: z.string().nullable().describe('The user\'s own audio (an https URL they attached) to use as the soundtrack instead of a track; null to use `music`.'),
  music: z.enum(['upbeat', 'bright', 'driving', 'smooth', 'energetic', 'none']).describe(`Background track: ${MUSIC_KEYS.map((k) => `${k} (${MUSIC_TRACKS[k].label})`).join(', ')}, or none.`),
  scenes: z.array(sceneSchema).min(3).max(8).describe('In order: hook first, outro last, 2–3 highlights between. Durations add up to 15–25 seconds.'),
});
export type Storyboard = z.infer<typeof storyboardSchema>;

const MIN_SCENE = 1.2;
const MAX_SCENE = 6;

/** Checks a storyboard and tidies it (durations, lengths). Returns the problems to fix, if any. */
export function validateStoryboard(sb: Storyboard): { storyboard: Storyboard; problems: string[] } {
  const problems: string[] = [];
  const scenes = sb.scenes.map((s, i) => {
    const where = `Scene ${i + 1} (${s.type})`;
    if (s.type !== 'image' && s.type !== 'clip' && !s.headline?.trim()) problems.push(`${where} needs a headline.`);
    if (s.type === 'image' && !/^https:\/\//.test(s.image_url ?? '')) problems.push(`${where} needs an https image_url.`);
    if (s.type === 'clip' && !/^https:\/\//.test(s.video_url ?? '')) problems.push(`${where} needs an https video_url.`);
    if (s.type === 'features' && (!s.items || s.items.filter((x) => x.trim()).length < 2)) problems.push(`${where} needs 2–3 items.`);
    if (s.type === 'stat' && !s.value?.trim()) problems.push(`${where} needs a value.`);
    return {
      ...s,
      duration: Math.min(MAX_SCENE, Math.max(MIN_SCENE, Number(s.duration) || 3)),
      headline: s.headline?.trim().slice(0, 90) || null,
      text: s.text?.trim().slice(0, 140) || null,
      items: s.items?.map((x) => x.trim().slice(0, 90)).filter(Boolean).slice(0, 3) ?? null,
      value: s.value?.trim().slice(0, 16) || null,
      clip_start: s.clip_start != null && Number.isFinite(s.clip_start) ? Math.max(0, s.clip_start) : null,
    };
  });
  if (scenes[0]?.type !== 'hook') problems.push('The first scene must be the hook (type "hook").');
  const total = scenes.reduce((n, s) => n + s.duration, 0);
  if (total < 10 || total > 32) problems.push(`The scenes add up to ${total.toFixed(1)}s; aim for 15–25s.`);
  if (sb.music_url && !/^https:\/\//.test(sb.music_url)) problems.push('music_url must be an https URL.');
  return { storyboard: { ...sb, title: sb.title.trim().slice(0, 80) || 'Video', scenes }, problems };
}
