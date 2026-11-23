// Files on the computer Poppit runs on, referenced as file:// URLs (for example
// "file:///Users/me/Videos/A01_clip.mp4"). Only used when Poppit runs locally (see lib/local-media.ts).
// Safe for the browser and the server.

export const LOCAL_VIDEO_EXT = /\.(mp4|mov|m4v|webm)$/i;
export const LOCAL_IMAGE_EXT = /\.(jpe?g|png|webp)$/i;

/** Whether the URL points at a file on this computer. */
export const isLocalFileUrl = (url: string | null | undefined): boolean => !!url && /^file:\/\//i.test(url);

/** Where the browser can load a file on this computer (through Poppit; browsers can't open file:// from a page). */
export const localPreviewSrc = (url: string) => `/api/local-media?url=${encodeURIComponent(url)}`;
