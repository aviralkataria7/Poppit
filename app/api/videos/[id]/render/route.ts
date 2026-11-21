import { getCurrentUser } from '@/lib/session';
import { claimRender, getProject, updateProject } from '@/lib/video/projects';
import { validateStoryboard } from '@/lib/video/storyboard';
import { queueRender } from '@/lib/video/studio';

// POST /api/videos/[id]/render — renders the saved storyboard in the background (about a minute);
// the project goes rendering → ready (its draft updated) or failed. Poll GET /api/videos/[id].

export const runtime = 'nodejs';

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const id = (await params).id;
  const project = await getProject(user.uid, id);
  if (!project) return Response.json({ error: 'This video no longer exists.' }, { status: 404 });
  const { problems } = validateStoryboard(project.storyboard);
  if (problems.length) return Response.json({ error: 'Fix these first:', problems }, { status: 400 });
  if (!(await claimRender(user.uid, id))) return Response.json({ error: 'This video is already rendering.' }, { status: 409 });
  try {
    await queueRender(user.uid, id);
  } catch (error) {
    console.error('Queuing a video render failed:', error);
    await updateProject(user.uid, id, { status: 'failed', error: 'The render couldn’t start. Please try again.' });
    return Response.json({ error: 'The render couldn’t start. Please try again.' }, { status: 502 });
  }
  return Response.json({ project: await getProject(user.uid, id) });
}
