import type { PostMedia } from '@/lib/posts/types';

// Client-side: uploads a video straight from the browser to ImageKit, with a one-time signature
// from our server (/api/media/upload-auth), into the user's own folder. Used by the post composer
// and the agent chat. Shown in the Media library afterwards.

const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"];
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

/** Uploads a video straight from the browser to ImageKit, with a token our server signs. */
export async function uploadVideo(file: File): Promise<PostMedia> {
  if (!VIDEO_TYPES.includes(file.type))
    throw new Error("Use an MP4, MOV or WebM video.");
  if (file.size > MAX_VIDEO_BYTES)
    throw new Error("Videos can be up to 500 MB.");
  const authRes = await fetch("/api/media/upload-auth", { method: "POST" });
  const auth = await authRes.json().catch(() => null);
  if (!authRes.ok || !auth?.signature)
    throw new Error(
      typeof auth?.error === "string"
        ? auth.error
        : "Could not start the upload.",
    );
  const form = new FormData();
  form.append("file", file);
  form.append(
    "fileName",
    file.name.replace(/[^\w.-]+/g, "_").slice(0, 120) || "video.mp4",
  );
  form.append("publicKey", auth.publicKey);
  form.append("signature", auth.signature);
  form.append("expire", String(auth.expire));
  form.append("token", auth.token);
  form.append("folder", auth.folder);
  form.append("useUniqueFileName", "true");
  form.append("tags", "post,upload,video");
  const res = await fetch("https://upload.imagekit.io/api/v1/files/upload", {
    method: "POST",
    body: form,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.url)
    throw new Error(
      typeof data?.message === "string"
        ? `The upload failed: ${data.message}`
        : "The video upload failed.",
    );
  const media: PostMedia = {
    url: data.url,
    fileId: data.fileId ?? null,
    name: data.name ?? file.name,
    kind: "video",
    width: data.width ?? null,
    height: data.height ?? null,
    source: "upload",
    originalUrl: null,
    transformation: null,
  };
  // Show it in the media library too (best effort).
  void fetch("/api/media/library", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media: { url: media.url, fileId: media.fileId, name: media.name, kind: "video", width: media.width, height: media.height } }),
  }).catch(() => {});
  return media;
}

