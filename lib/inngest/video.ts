import { inngest } from './client';
import { renderProject, VIDEO_RENDER_EVENT, type VideoRenderData } from '@/lib/video/studio';
import { updateProject } from '@/lib/video/projects';

// Video Studio renders, in the background (a render takes about a minute). One per user at a time;
// the renderer itself runs one render at a time per worker.

export const renderVideoProject = inngest.createFunction(
  {
    id: 'render-video-project',
    name: 'Render a Video Studio project',
    retries: 0,
    concurrency: [{ key: 'event.data.uid', limit: 1 }],
    onFailure: async ({ event, error }) => {
      const data = event.data.event.data as VideoRenderData;
      await updateProject(data.uid, data.projectId, { status: 'failed', error: error.message.slice(0, 300) }).catch(() => {});
    },
  },
  { event: VIDEO_RENDER_EVENT },
  async ({ event, step }) => {
    const { uid, projectId } = event.data as VideoRenderData;
    const project = await step.run('render', async () => {
      const p = await renderProject(uid, projectId);
      return { status: p.status, videoUrl: p.videoUrl };
    });
    return project;
  },
);

export const videoFunctions = [renderVideoProject];
