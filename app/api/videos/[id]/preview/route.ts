import { getCurrentUser } from '@/lib/session';
import { getProject } from '@/lib/video/projects';
import { validateStoryboard } from '@/lib/video/storyboard';
import { previewProject } from '@/lib/video/studio';
import { VideoInputError } from '@/lib/video/render';

// POST /api/videos/[id]/preview — still frames of each scene of the saved storyboard (a few
// seconds; no video is rendered or saved).

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const project = await getProject(user.uid, (await params).id);
  if (!project) return Response.json({ error: 'This video no longer exists.' }, { status: 404 });
  const { storyboard, problems } = validateStoryboard(project.storyboard);
  if (problems.length) return Response.json({ error: 'Fix these first:', problems }, { status: 400 });
  try {
    return Response.json(await previewProject(user.uid, project, storyboard));
  } catch (error) {
    if (error instanceof VideoInputError) return Response.json({ error: error.message }, { status: 400 });
    console.error('Video preview failed:', error);
    return Response.json({ error: 'The preview couldn’t be made. Please try again.' }, { status: 502 });
  }
}
