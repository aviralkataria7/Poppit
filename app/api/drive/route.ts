import { getCurrentUser } from '@/lib/session';
import { disconnectDrive, getDriveStatus } from '@/lib/drive/auth';

// GET    /api/drive  is Google Drive connected (and which account)
// DELETE /api/drive  disconnects it (revokes Poppit's access at Google)

export const runtime = 'nodejs';

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  return Response.json(await getDriveStatus(user.uid), { headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  try {
    await disconnectDrive(user.uid);
    return Response.json({ ok: true });
  } catch (error) {
    console.error('Disconnecting Google Drive failed:', error);
    return Response.json({ error: 'Couldn’t disconnect Google Drive. Please try again.' }, { status: 500 });
  }
}
