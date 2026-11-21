import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { AiKeysMissingError } from '@/lib/integrations/ai-keys';
import { createProject, listProjects } from '@/lib/video/projects';
import { writeStoryboard } from '@/lib/video/studio';
import { VIDEO_FORMATS } from '@/lib/video/storyboard';

// GET  /api/videos  the active campaign's video projects (Video Studio), newest first
// POST /api/videos  { brief, format, platform, mediaUrls, inspiration? } → the AI writes a storyboard → a new
//                   project (nothing rendered yet; the user edits and renders it in the studio)

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) return Response.json({ projects: [] });
  try {
    return Response.json({ projects: await listProjects(user.uid, campaign.id) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Loading video projects failed:', error);
    return Response.json({ error: 'Could not load your videos. Please try again.' }, { status: 500 });
  }
}

const bodySchema = z.object({
  brief: z.string().trim().min(10, 'Tell the editor a bit more about the video (at least a sentence).').max(2000),
  format: z.enum(VIDEO_FORMATS).default('vertical'),
  platform: z.enum(['instagram', 'youtube']).default('instagram'),
  mediaUrls: z.array(z.string().url().startsWith('https://')).max(8).default([]),
  // From POST /api/videos/inspiration (a style recipe; text the writer treats as material).
  inspiration: z
    .object({
      source: z.string().max(300),
      kind: z.enum(['youtube', 'instagram', 'recording']),
      depth: z.enum(['watched', 'frames', 'cover']),
      summary: z.array(z.string().max(40)).max(5),
      notes: z.string().max(3000),
    })
    .nullable()
    .default(null),
});

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? 'Check the brief.' }, { status: 400 });
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) return Response.json({ error: 'Pick a campaign first.' }, { status: 400 });
  try {
    const { storyboard, caption, hashtags } = await writeStoryboard(user.uid, campaign.id, parsed.data);
    const project = await createProject(user.uid, { campaignId: campaign.id, storyboard, caption, hashtags, platform: parsed.data.platform, inspiration: parsed.data.inspiration });
    return Response.json({ project });
  } catch (error) {
    if (error instanceof AiKeysMissingError) return Response.json({ error: error.message, needsKeys: true }, { status: 409 });
    console.error('Writing a storyboard failed:', error);
    return Response.json({ error: 'The storyboard couldn’t be written. Please try again.' }, { status: 502 });
  }
}
