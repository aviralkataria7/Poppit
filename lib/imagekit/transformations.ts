// ImageKit image transformations, shared by the browser (instant previews in the Edit Image dialog),
// the server (saving edited images) and the AI agents (the Creator's edit_image tool).
// Pure functions only: no keys, no network. Syntax follows ImageKit's docs:
//   resize & crop   w, h, c-, cm-pad_resize, fo-auto / fo-face, bg-        (image-resize-and-crop)
//   effects         rt-, fl-, bl-, e-sharpen, e-contrast, e-grayscale, r-, b-   (effects-and-enhancements)
//   overlays        l-text,ie-…,fs-,co-,bg-,pa-,lfo-…,l-end             (add-overlays-on-images)
//   AI              e-bgremove, e-changebg-prompte-, e-edit-prompte-, bg-genfill, e-upscale,
//                   e-retouch, e-dropshadow                              (ai-transformations)
//
// ImageKit allows one AI (asynchronous) operation per transformation chain. `planStages` splits a
// list into chains that each hold at most one AI operation; plain operations ride along.

export type TextPosition = 'top' | 'center' | 'bottom';

export type ImageOp =
  // AI (asynchronous, take seconds to a minute)
  | { type: 'remove_background' }
  | { type: 'change_background'; prompt: string }
  | { type: 'edit'; prompt: string }
  | { type: 'generative_fill'; width: number; height: number; prompt?: string | null }
  | { type: 'upscale' }
  | { type: 'retouch' }
  | { type: 'drop_shadow' }
  // Instant
  | { type: 'resize'; width: number; height: number; focus?: 'auto' | 'face' | 'center'; mode?: 'crop' | 'pad'; background?: string | null }
  | { type: 'rotate'; degrees: 90 | 180 | 270 }
  | { type: 'flip'; direction: 'h' | 'v' | 'h_v' }
  | { type: 'blur'; amount: number }
  | { type: 'sharpen'; amount?: number | null }
  | { type: 'contrast' }
  | { type: 'grayscale' }
  | { type: 'radius'; amount: number | 'max' }
  | { type: 'border'; width: number; color: string }
  | { type: 'background'; color: string }
  | { type: 'add_text'; text: string; position?: TextPosition | null; size?: number | null; color?: string | null; background?: string | null };

export type ImageOpType = ImageOp['type'];

export const AI_OPS: readonly ImageOpType[] = ['remove_background', 'change_background', 'edit', 'generative_fill', 'upscale', 'retouch', 'drop_shadow'];
export const isAiOp = (op: ImageOp) => AI_OPS.includes(op.type);

/** Text without emoji (ImageKit's overlay fonts can't draw them). */
export const stripEmoji = (text: string) => text.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu, '').replace(/\s{2,}/g, ' ').trim();

/** Base64 (UTF-8), percent-encoded the way ImageKit's docs show. Works in the browser and Node. */
function b64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return encodeURIComponent(btoa(binary));
}

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(Math.round(n), min), max);
/** A hex color without '#' (RRGGBB or RRGGBBAA); invalid values fall back. */
const hex = (value: string | null | undefined, fallback: string) => {
  const v = (value ?? '').replace(/^#/, '');
  return /^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(v) ? v.toUpperCase() : fallback;
};

/** The ImageKit parameters for one operation. Throws for operations missing what they need. */
export function opParams(op: ImageOp): string {
  switch (op.type) {
    case 'remove_background':
      return 'e-bgremove';
    case 'change_background':
      if (!op.prompt?.trim()) throw new Error('Describe the new background.');
      return `e-changebg-prompte-${b64(op.prompt.trim())}`;
    case 'edit':
      if (!op.prompt?.trim()) throw new Error('Describe the edit.');
      return `e-edit-prompte-${b64(op.prompt.trim())}`;
    case 'generative_fill': {
      const fill = op.prompt?.trim() ? `bg-genfill-prompte-${b64(op.prompt.trim())}` : 'bg-genfill';
      return `${fill},w-${clamp(op.width, 64, 4096)},h-${clamp(op.height, 64, 4096)},cm-pad_resize`;
    }
    case 'upscale':
      return 'e-upscale';
    case 'retouch':
      return 'e-retouch';
    case 'drop_shadow':
      return 'e-dropshadow';
    case 'resize': {
      const size = `w-${clamp(op.width, 16, 4096)},h-${clamp(op.height, 16, 4096)}`;
      if (op.mode === 'pad') return `${size},cm-pad_resize,bg-${hex(op.background, 'FFFFFF')}`;
      // Crops to the exact size, keeping the important part (or faces) in frame.
      return `${size},fo-${op.focus ?? 'auto'}`;
    }
    case 'rotate':
      return `rt-${op.degrees}`;
    case 'flip':
      return `fl-${op.direction}`;
    case 'blur':
      return `bl-${clamp(op.amount, 1, 100)}`;
    case 'sharpen':
      return op.amount ? `e-sharpen-${clamp(op.amount, 1, 100)}` : 'e-sharpen';
    case 'contrast':
      return 'e-contrast';
    case 'grayscale':
      return 'e-grayscale';
    case 'radius':
      return `r-${op.amount === 'max' ? 'max' : clamp(op.amount, 1, 2000)}`;
    case 'border':
      return `b-${clamp(op.width, 1, 200)}_${hex(op.color, 'FFFFFF')}`;
    case 'background':
      return `bg-${hex(op.color, 'FFFFFF')}`;
    case 'add_text': {
      // ImageKit's text fonts have no emoji: they would render as empty boxes, so they're left out.
      const text = stripEmoji(op.text ?? '');
      if (!text) throw new Error('Type the text to add (emoji can’t be drawn on images).');
      const anchor = op.position === 'top' ? 'lfo-top' : op.position === 'center' ? 'lfo-center' : 'lfo-bottom';
      const bg = op.background === null ? '' : `,bg-${hex(op.background, '00000099')}`;
      return `l-text,ie-${b64(text)},fs-${clamp(op.size ?? 56, 8, 400)},co-${hex(op.color, 'FFFFFF')}${bg},pa-24,r-12,${anchor},l-end`;
    }
  }
}

/** Splits operations into transformation chains with at most one AI operation each, in order. */
export function planStages(ops: ImageOp[]): ImageOp[][] {
  const stages: ImageOp[][] = [];
  for (const op of ops) {
    const last = stages[stages.length - 1];
    if (!last || (isAiOp(op) && last.some(isAiOp))) stages.push([op]);
    else last.push(op);
  }
  return stages;
}

/** One chain as ImageKit's `tr` value (steps separated by ':'). */
export const chainOf = (ops: ImageOp[]) => ops.map(opParams).join(':');

/**
 * The image URL with a transformation chain applied (replacing any existing `tr`). Commas and colons
 * stay literal (ImageKit syntax); only the base64 parts are percent-encoded.
 */
export function withTransformation(imageUrl: string, ops: ImageOp[]): string {
  if (ops.length === 0) return imageUrl;
  const url = new URL(imageUrl);
  url.searchParams.delete('tr');
  const rest = url.search.slice(1);
  return `${url.origin}${url.pathname}?${rest ? `${rest}&` : ''}tr=${chainOf(ops)}`;
}

/**
 * The video's original file, untouched (`tr=orig-true`). ImageKit otherwise re-encodes videos on
 * delivery, which uses the plan's video processing allowance; when that runs out it answers 403
 * ("Video transformations limit exceeded") and videos stop playing, rendering and publishing.
 * Every video Poppit plays, downloads or hands to Instagram/YouTube goes through this.
 * Non-ImageKit URLs are returned as is.
 */
export function originalVideo(videoUrl: string): string {
  try {
    const url = new URL(videoUrl);
    if (!url.hostname.endsWith('imagekit.io')) return videoUrl;
    url.searchParams.delete('tr');
    const rest = url.search.slice(1);
    return `${url.origin}${url.pathname}?${rest ? `${rest}&` : ''}tr=orig-true`;
  } catch {
    return videoUrl;
  }
}

/** For <video> previews: the original file, opening on a frame just after the start (shows a still). */
export const videoPreviewSrc = (videoUrl: string) => `${originalVideo(videoUrl)}#t=0.1`;

/**
 * No ImageKit poster for videos any more: `/ik-thumbnail.jpg` is a video transformation too (it uses
 * the same allowance). Callers fall back to a <video> showing the first frame (videoPreviewSrc).
 */
export function videoPoster(_videoUrl: string, _width: number): string | null {
  return null;
}

/** A resized URL for thumbnails and previews (cheap: no AI). Non-ImageKit URLs are returned as is. */
export function thumbnail(imageUrl: string, width: number): string {
  try {
    const url = new URL(imageUrl);
    if (!url.hostname.endsWith('imagekit.io')) return imageUrl;
    // Chain the resize after any existing transformation.
    const existing = url.searchParams.get('tr');
    url.searchParams.delete('tr');
    const rest = url.search.slice(1);
    return `${url.origin}${url.pathname}?${rest ? `${rest}&` : ''}tr=${existing ? `${existing}:` : ''}w-${Math.round(width)}`;
  } catch {
    return imageUrl;
  }
}

/** Canvas sizes for each platform's main formats. */
export const PLATFORM_SIZES = {
  instagram_square: { label: 'Instagram square', width: 1080, height: 1080 },
  instagram_portrait: { label: 'Instagram portrait', width: 1080, height: 1350 },
  story: { label: 'Story / Reel / Short', width: 1080, height: 1920 },
  youtube: { label: 'YouTube thumbnail', width: 1280, height: 720 },
} as const;
export type PlatformSize = keyof typeof PLATFORM_SIZES;

// ---------- the agent tool's flat format ----------

/** Operations as the AI agent describes them (flat fields, for the model's tool schema). */
export const AGENT_IMAGE_OPS = [
  'remove_background',
  'change_background',
  'edit',
  'generative_fill',
  'resize',
  'upscale',
  'retouch',
  'drop_shadow',
  'add_text',
  'grayscale',
  'blur',
  'rotate',
  'radius',
] as const;

export type AgentImageOp = {
  type: (typeof AGENT_IMAGE_OPS)[number];
  prompt: string | null;
  width: number | null;
  height: number | null;
  position: TextPosition | null;
};

/** Converts the agent's flat operation into an ImageOp. */
export function fromAgentOp(op: AgentImageOp): ImageOp {
  switch (op.type) {
    case 'change_background':
    case 'edit':
      return { type: op.type, prompt: op.prompt ?? '' };
    case 'generative_fill':
      return { type: 'generative_fill', width: op.width ?? 1080, height: op.height ?? 1350, prompt: op.prompt };
    case 'resize':
      return { type: 'resize', width: op.width ?? 1080, height: op.height ?? 1080, focus: 'auto' };
    case 'add_text':
      return { type: 'add_text', text: op.prompt ?? '', position: op.position };
    case 'blur':
      return { type: 'blur', amount: op.width ?? 10 };
    case 'rotate':
      return { type: 'rotate', degrees: op.width === 180 ? 180 : op.width === 270 ? 270 : 90 };
    case 'radius':
      return { type: 'radius', amount: op.width ?? 'max' };
    default:
      return { type: op.type };
  }
}
