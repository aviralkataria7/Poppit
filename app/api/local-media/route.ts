import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { getCurrentUser } from '@/lib/session';
import { isLocalRun, localFile } from '@/lib/local-media';

// GET /api/local-media?url=file:///… — a video or image on the computer Poppit runs on, for the
// previews on the Posts page (a page can't open file:// links itself). Only when Poppit runs
// locally, only for a signed-in user, and only media files in the home folder (see localFile).
// Supports Range requests so videos can seek.

export const runtime = 'nodejs';

const TYPES: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export async function GET(req: Request) {
  if (!isLocalRun()) return new Response(null, { status: 404 });
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401 });
  const url = new URL(req.url).searchParams.get('url');
  const file = url ? await localFile(url) : null;
  if (!file) return new Response(null, { status: 404 });

  const type = TYPES[file.name.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream';
  const headers: Record<string, string> = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=300' };
  const range = req.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, file.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1;
    if (start >= file.size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${file.size}` } });
    const body = Readable.toWeb(createReadStream(file.path, { start, end })) as ReadableStream;
    return new Response(body, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${file.size}`, 'Content-Length': String(end - start + 1) } });
  }
  return new Response(Readable.toWeb(createReadStream(file.path)) as ReadableStream, { headers: { ...headers, 'Content-Length': String(file.size) } });
}
