import { cookies } from 'next/headers';
import { z } from 'zod';
import { getCurrentUser, SESSION_COOKIE } from '@/lib/session';
import { isValidTimeZone } from '@/lib/orchestration/repeat';
import { deleteAccount, updateProfile } from '@/lib/profile';
import { ACTIVE_CAMPAIGN_COOKIE } from '@/lib/campaigns';

// PATCH  /api/me  { name?, timeZone?, photo? }   Settings → Profile
// DELETE /api/me  { confirm: "DELETE" }          deletes the account and all of its data

export const runtime = 'nodejs';
export const maxDuration = 120;

const PHOTO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const patchSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  timeZone: z.string().max(64).nullable().optional(),
  photo: z.string().max(200_000).regex(PHOTO).nullable().optional(),
});

export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Check the fields and try again (photos up to about 150 KB after resizing).' }, { status: 400 });
  if (parsed.data.timeZone && !isValidTimeZone(parsed.data.timeZone)) return Response.json({ error: 'That time zone isn’t valid.' }, { status: 400 });
  await updateProfile(user.uid, parsed.data);
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (body?.confirm !== 'DELETE') return Response.json({ error: 'Type DELETE to confirm.' }, { status: 400 });
  try {
    await deleteAccount(user.uid);
  } catch (error) {
    console.error(`Deleting account ${user.uid} failed:`, error);
    return Response.json({ error: 'Could not delete the account. Please try again.' }, { status: 500 });
  }
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  jar.delete(ACTIVE_CAMPAIGN_COOKIE);
  return Response.json({ ok: true });
}
