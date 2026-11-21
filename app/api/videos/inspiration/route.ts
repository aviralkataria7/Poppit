import { getCurrentUser } from '@/lib/session';
import { AiKeysMissingError } from '@/lib/integrations/ai-keys';
import { InspirationError, MAX_RECORDING_BYTES, inspirationFromLink, inspirationFromRecording } from '@/lib/video/inspiration';

// POST /api/videos/inspiration — studies a reel the user likes, as style inspiration only:
//   JSON { link }          a YouTube or Instagram link
//   multipart "file"       a screen recording (analysed, then deleted; never stored)
// Returns { inspiration: { source, kind, depth, summary, notes } }. Nothing is saved here.

export const runtime = 'nodejs';
export const maxDuration = 180;

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  try {
    let inspiration;
    if ((request.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const length = Number(request.headers.get('content-length') || 0);
      if (length > MAX_RECORDING_BYTES + 1_000_000) return Response.json({ error: 'Recordings can be up to 100 MB.' }, { status: 413 });
      const form = await request.formData().catch(() => null);
      const file = form?.get('file');
      if (!(file instanceof File)) return Response.json({ error: 'Choose a screen recording.' }, { status: 400 });
      inspiration = await inspirationFromRecording(user.uid, { data: new Uint8Array(await file.arrayBuffer()), type: file.type, name: file.name });
    } else {
      const body = (await request.json().catch(() => null)) as { link?: unknown } | null;
      if (typeof body?.link !== 'string' || !body.link.trim() || body.link.length > 500) return Response.json({ error: 'Paste a reel link.' }, { status: 400 });
      inspiration = await inspirationFromLink(user.uid, body.link);
    }
    return Response.json({ inspiration });
  } catch (error) {
    if (error instanceof InspirationError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof AiKeysMissingError) return Response.json({ error: error.message, needsKeys: true }, { status: 409 });
    console.error('Studying the inspiration failed:', error);
    return Response.json({ error: 'Couldn’t study that reel right now. Please try again, or try a screen recording.' }, { status: 502 });
  }
}
