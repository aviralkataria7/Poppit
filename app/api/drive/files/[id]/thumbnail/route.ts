import { getCurrentUser } from '@/lib/session';
import { driveThumbnail, isUsersDriveFile } from '@/lib/drive/files';

// GET /api/drive/files/[id]/thumbnail — a preview image of a Drive file the user added (Drive
// thumbnails need the user's access, so the browser can't load them directly).

export const runtime = 'nodejs';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401 });
  const { id } = await params;
  if (!(await isUsersDriveFile(user.uid, id))) return new Response(null, { status: 404 });
  const img = await driveThumbnail(user.uid, id);
  if (!img?.body) return new Response(null, { status: 404 });
  return new Response(img.body, { headers: { 'Content-Type': img.headers.get('content-type') ?? 'image/jpeg', 'Cache-Control': 'private, max-age=3600' } });
}
