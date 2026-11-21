import { getCurrentUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { DriveFileError, addDriveFile, listDriveFiles } from '@/lib/drive/files';

// GET  /api/drive/files  the Drive files added to the active campaign (references only)
// POST /api/drive/files  { fileId } (picked with Google's picker) or { link } (a Drive link) →
//                        checks Poppit can read it, remembers it, returns { file }

export const runtime = 'nodejs';

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const campaign = await getActiveCampaign(user.uid);
  return Response.json({ files: campaign ? await listDriveFiles(user.uid, campaign.id) : [] }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { fileId?: unknown; link?: unknown } | null;
  const fileId = typeof body?.fileId === 'string' ? body.fileId : undefined;
  const link = typeof body?.link === 'string' && body.link.length < 1000 ? body.link : undefined;
  if (!fileId && !link) return Response.json({ error: 'Pick a file or paste a Drive link.' }, { status: 400 });
  try {
    const campaign = await getActiveCampaign(user.uid);
    return Response.json({ file: await addDriveFile(user.uid, campaign?.id ?? null, { fileId, link }) });
  } catch (error) {
    if (error instanceof DriveFileError) return Response.json({ error: error.message }, { status: 400 });
    console.error('Adding a Drive file failed:', error);
    return Response.json({ error: error instanceof Error && /Reconnect|connected again/.test(error.message) ? error.message : 'Couldn’t reach Google Drive. Please try again.' }, { status: 502 });
  }
}
