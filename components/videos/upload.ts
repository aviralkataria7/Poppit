import { uploadVideo } from '@/components/media/upload-video';

// Client-side: uploads an image, video or audio file for the Video Studio (images and videos land
// in the Media library too).

export type StudioMedia = { url: string; name: string; kind: 'image' | 'video' | 'audio' };

export async function uploadStudioFile(file: File): Promise<StudioMedia> {
  if (file.type.startsWith('video/')) {
    const media = await uploadVideo(file);
    return { url: media.url, name: media.name, kind: 'video' };
  }
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/chat/upload', { method: 'POST', body: form });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.attachment?.url) throw new Error(typeof data?.error === 'string' ? data.error : 'The upload failed.');
  return { url: data.attachment.url, name: data.attachment.name, kind: data.attachment.type };
}

export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/avif';
export const VIDEO_ACCEPT = 'video/mp4,video/quicktime,video/webm';
export const AUDIO_ACCEPT = 'audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/aac,audio/ogg';
