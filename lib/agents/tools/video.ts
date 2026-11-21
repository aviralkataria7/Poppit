import 'server-only';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { listLibrary, recordMedia } from '@/lib/media-library';
import { listDriveFiles } from '@/lib/drive/files';
import { saveDraft } from '@/lib/orchestration/store';
import { saveChatMessage } from '@/lib/agent-chats';
import { agentName } from '@/lib/ai/master-review';
import { MASTER_ID } from '@/lib/orchestration/types';
import { renderVideo, VideoInputError } from '@/lib/video/render';
import { MUSIC_CREDIT, storyboardSchema, validateStoryboard } from '@/lib/video/storyboard';
import { createProject, updateProject } from '@/lib/video/projects';
import { InspirationError, inspirationFromLink } from '@/lib/video/inspiration';
import { ctxOf } from '../context';
import { withUpdates } from '../guidance';
import { reportStep } from '../sandbox-access';

// Video Editor tools (the /brag recipe, inside Poppit):
//   list_campaign_media   images it can show: the brand logo, product shots, generated images
//   create_video          storyboard → our templates → Hyperframes render → MP4 on ImageKit, in the
//                         Media library, as an AI draft (with the music credit) and previewed in chat

export const listCampaignMediaTool = tool({
  name: 'list_campaign_media',
  description: "List images you can put in the video: the brand's logo and the campaign's images (uploads, generated images, post images). Returns URLs to use as image_url / video_url / music_url in create_video (Google Drive links work as they are).",
  parameters: z.object({}),
  execute: async (_args, runContext) => {
    const ctx = ctxOf(runContext);
    const lines: string[] = [];
    if (ctx.brand?.logoUrl) lines.push(`- brand logo (used automatically in the outro): ${ctx.brand.logoUrl}`);
    if (ctx.campaignId) {
      const items = await listLibrary(ctx.uid, ctx.campaignId).catch(() => []);
      for (const m of items.slice(0, 30)) lines.push(`- ${m.kind} "${m.name}" (${m.source}${m.width && m.height ? `, ${m.width}×${m.height}` : ''}): ${m.url}`);
      // Files from the user's Google Drive (used straight from Drive when the video is made).
      const drive = await listDriveFiles(ctx.uid, ctx.campaignId).catch(() => []);
      for (const f of drive.slice(0, 20)) lines.push(`- ${f.kind} "${f.name}" (Google Drive${f.size ? `, ${Math.round(f.size / 1_000_000)} MB` : ''}): ${f.url}`);
    }
    return lines.length ? `Images and videos you can use (videos go in "clip" scenes):\n${lines.join('\n')}` : 'No images in this campaign yet. Use generate_image to make the visuals you need (product shot, scene), then use their URLs.';
  },
});

export const studyInspirationTool = tool({
  name: 'study_inspiration',
  description:
    'When the user shares a reel or Short they like (a YouTube or Instagram link) as inspiration: learn its style (hook technique, structure and timing, pace, text style, look, music mood). Returns a style recipe. Use the technique only; never its words, footage, brand or music.',
  parameters: z.object({ link: z.string().describe('The YouTube or Instagram link the user shared.') }),
  timeoutMs: 180_000,
  execute: async ({ link }, runContext) => {
    const ctx = ctxOf(runContext);
    await reportStep(ctx, 'Studying the reel you shared for its style');
    try {
      const insp = await inspirationFromLink(ctx.uid, link);
      return withUpdates(ctx, `${insp.notes}\n\nMap this onto your storyboard: same hook technique, structure, timing and pace, with this brand's own words, visuals and claims.`);
    } catch (error) {
      if (error instanceof InspirationError) return withUpdates(ctx, `Couldn't study that link: ${error.message} Continue without it and tell the user, in report_result, that a screen recording uploaded in the Video Studio (Make a video → Inspiration) gives a full analysis.`);
      console.error('Studying inspiration failed:', error);
      return withUpdates(ctx, "Couldn't study that link right now. Continue without it and mention it in report_result.");
    }
  },
});

export const createVideoTool = tool({
  name: 'create_video',
  description:
    'Render a short video (15–25 s) from your storyboard with Poppit’s video templates, and save it: Media library, an AI draft ready to schedule, and a preview in the chat. Takes about a minute. Fix any problems it reports and call it again.',
  parameters: storyboardSchema.extend({
    caption: z.string().describe('The post caption for the video (without hashtags). The music credit is added automatically.'),
    hashtags: z.array(z.string()).describe('3–8 hashtags.'),
    platform: z.enum(['instagram', 'youtube']).describe('instagram for Reels, youtube for Shorts.'),
  }),
  timeoutMs: 420_000,
  execute: async (args, runContext) => {
    const ctx = ctxOf(runContext);
    const { caption, hashtags, platform, ...raw } = args;
    const { storyboard, problems } = validateStoryboard(raw);
    if (problems.length) return withUpdates(ctx, `The storyboard needs fixing before rendering:\n- ${problems.join('\n- ')}`);

    await reportStep(ctx, `Rendering the video "${storyboard.title}"`);
    const name = storyboard.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'video';
    try {
      const video = await renderVideo({ uid: ctx.uid, campaignId: ctx.campaignId, storyboard, brand: ctx.brand ?? null, brandName: ctx.campaignName, name });

      await recordMedia(ctx.uid, ctx.campaignId, { url: video.url, fileId: video.fileId, name: video.name, source: 'generated', width: video.width, height: video.height, kind: 'video' });
      // The credit is for our bundled tracks only (the user's own audio needs none from us).
      const credit = !storyboard.music_url && storyboard.music !== 'none' ? `\n\n${MUSIC_CREDIT}` : '';
      // Saved as a Video Studio project too, so the user can edit the scenes and render it again.
      const project = await createProject(ctx.uid, { campaignId: ctx.campaignId, storyboard, caption, hashtags, platform, status: 'ready' });
      const draftId = await saveDraft(
        ctx.uid,
        { campaignId: ctx.campaignId, planId: ctx.planId, taskId: ctx.taskId, runId: ctx.runId, videoProjectId: project.id },
        {
          platform,
          type: 'reel_script',
          title: storyboard.title,
          body: `${caption.trim()}${credit}`,
          hashtags: hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).slice(0, 30),
          imageUrls: [video.url],
          notes: `Video: ${storyboard.format}, ${video.duration.toFixed(1)}s, ${storyboard.tone} tone${storyboard.music_url ? ', your own audio' : storyboard.music !== 'none' ? `, music "${storyboard.music}" (${MUSIC_CREDIT})` : ', no music'}.`,
        },
      );
      await updateProject(ctx.uid, project.id, { videoUrl: video.url, posterUrl: video.posterUrl, duration: video.duration, draftId, renderedAt: Date.now() });
      ctx.draftIds.push(draftId);
      ctx.generated.push({ type: 'file', name: video.name, url: video.url, sandboxPath: null, mimeType: 'video/mp4', metadata: { format: storyboard.format, duration: video.duration, poster: video.posterUrl } });
      await saveChatMessage(ctx.uid, ctx.campaignId, MASTER_ID, {
        from: 'agent',
        kind: 'artifact',
        planId: ctx.planId,
        text: `${agentName(ctx.agentType)} made the video **${storyboard.title}** (${video.duration.toFixed(0)}s, ${storyboard.format}). [Watch it](${video.url}). It's saved as a draft on the Posts page; [edit it in the Video Studio](/dashboard/videos/${project.id}).`,
        attachments: video.posterUrl ? [{ type: 'image', url: video.posterUrl, name: `${video.name} (thumbnail)` }] : [],
      }).catch(() => {});
      return withUpdates(ctx, JSON.stringify({ url: video.url, poster: video.posterUrl, duration: video.duration, draft_id: draftId, studio: `/dashboard/videos/${project.id}`, note: 'Saved to the Media library and as a draft. Include the URL in report_result.' }));
    } catch (error) {
      if (error instanceof VideoInputError) return withUpdates(ctx, `Couldn't use an image: ${error.message} Use another image URL (list_campaign_media or generate_image) and call create_video again.`);
      console.error('Video render failed:', error);
      return withUpdates(ctx, `The video couldn't be rendered: ${error instanceof Error ? error.message : 'unknown error'}. Simplify the storyboard (shorter text, fewer scenes) and try once more; if it fails again, report the problem.`);
    }
  },
});
