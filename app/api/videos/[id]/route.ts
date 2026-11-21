import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { deleteProject, getProject, updateProject } from '@/lib/video/projects';
import { storyboardSchema, validateStoryboard } from '@/lib/video/storyboard';

// GET    /api/videos/[id]  one video project
// PATCH  /api/videos/[id]  { storyboard?, caption?, hashtags?, platform? } (not while rendering)
// DELETE /api/videos/[id]  removes the project (its rendered video and draft stay)

export const runtime = 'nodejs';
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const project = await getProject(user.uid, (await params).id);
  if (!project) return Response.json({ error: 'This video no longer exists.' }, { status: 404 });
  return Response.json({ project }, { headers: { 'Cache-Control': 'no-store' } });
}

const patchSchema = z.object({
  storyboard: storyboardSchema.optional(),
  caption: z.string().max(2200).optional(),
  hashtags: z.array(z.string().max(60)).max(30).optional(),
  platform: z.enum(['instagram', 'youtube']).optional(),
});

export async function PATCH(request: Request, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const id = (await params).id;
  const project = await getProject(user.uid, id);
  if (!project) return Response.json({ error: 'This video no longer exists.' }, { status: 404 });
  if (project.status === 'rendering') return Response.json({ error: 'Wait for the render to finish before editing.' }, { status: 409 });
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Some of the changes aren’t valid. Check the scenes and try again.' }, { status: 400 });
  const { storyboard: raw, ...rest } = parsed.data;
  const checked = raw ? validateStoryboard(raw) : null;
  await updateProject(user.uid, id, { ...rest, ...(checked ? { storyboard: checked.storyboard } : {}) });
  return Response.json({ project: await getProject(user.uid, id), problems: checked?.problems ?? [] });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const id = (await params).id;
  const project = await getProject(user.uid, id);
  if (!project) return Response.json({ ok: true });
  if (project.status === 'rendering') return Response.json({ error: 'Wait for the render to finish before deleting.' }, { status: 409 });
  await deleteProject(user.uid, id);
  return Response.json({ ok: true });
}
