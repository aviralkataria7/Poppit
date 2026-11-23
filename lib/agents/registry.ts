import 'server-only';
import { specialistModel, withModel } from '@/lib/ai/models';
import { Agent, type Tool, type ToolToFinalOutputFunction } from '@openai/agents';
import { initAgentsSdk } from '@/lib/ai/openai-client';
import { buildTaskInstructions } from '@/lib/ai/agent-instructions';
import { agentName } from '@/lib/ai/master-review';
import { SPECIALIST_IDS, type SpecialistId } from '@/lib/orchestration/types';
import type { AgentTaskContext } from './context';
import { fileStorageTool } from './tools/files';
import { editImageTool, generateImageTool } from './tools/image';
import { browserTool } from './tools/browser';
import { platformSearchTool, saveResearchTool } from './tools/research';
import { contentIdeasTool, saveDraftTool, suggestHashtagsTool, writePostTool } from './tools/content';
import { findMediaTool, listLocalFolderTool, listSocialAccountsTool, schedulePostTool, scheduleSeriesTool } from './tools/publishing';
import { ANALYTICS_TOOLS } from './tools/analytics';
import { createVideoTool, listCampaignMediaTool, studyInspirationTool } from './tools/video';
import { REPORT_RESULT, askMasterTool, reportResultTool, requestUserActionTool, sendUpdateTool } from './tools/interaction';

// Every specialist is a definition: its own instructions and extra tools on top of the shared ones.
// Adding an agent means adding an entry here (plus its role in lib/agent-roles.ts and its id in
// SPECIALIST_IDS); the runner, sandbox, interruptions and hand-off work the same for all of them.
//
// Shared tools:
//   all agents      report_result, ask_master, send_update
//   usesSandbox     browser (Chrome, per-agent tab), file_storage (E2B only),
//                   request_user_action

export type AgentDefinition = {
  id: SpecialistId;
  /** Whether the agent works on the campaign's computer (E2B sandbox). */
  usesSandbox: boolean;
  /** How long a run may take before it wraps up with what it has (ms). */
  timeBudgetMs: number;
  /** Time for a revision the Master Agent asked for (ms); default 2 minutes. */
  revisionBudgetMs?: number;
  /** Extra instructions, added after the shared task instructions. */
  instructions?: string;
  /** Tools only this agent has. */
  tools?: Tool<AgentTaskContext>[];
};

export const AGENT_DEFINITIONS: Record<SpecialistId, AgentDefinition> = {
  research: {
    id: 'research',
    usesSandbox: true,
    timeBudgetMs: 5 * 60_000,
    tools: [platformSearchTool, saveResearchTool],
    instructions: `# Researching (you have 5 minutes)
- Start from your own knowledge. Social media best practice, platform mechanics, frameworks and audience psychology you already know: answer from that, without browsing.
- Go live only when the task needs current or specific facts: trends right now, a brand's or competitor's actual profile and recent posts, current hashtags or sounds, recent news, live numbers. Then:
  - platform_search on the right platform: web (Bing) for general searches, or youtube, instagram "@handle" / "#tag", x, linkedin, reddit, pinterest (google only if web fails: it often shows a human check),
  - open the 2–4 best results with the browser and read them; skip the rest.
- If a platform needs a login (Instagram, X, LinkedIn, Facebook often do), ask the user with request_user_action only if that platform is essential; otherwise use another source.
- Save what you learned with save_research (one entry per topic, with the source URLs), then call report_result with the brief.
- Only state numbers you actually saw, and say where. Keep it about social media.`,
  },
  creator: {
    id: 'creator',
    usesSandbox: true,
    timeBudgetMs: 5 * 60_000,
    tools: [writePostTool, suggestHashtagsTool, contentIdeasTool, saveDraftTool, generateImageTool, editImageTool],
    instructions: `# Creating content (you have 5 minutes)
- Pick the right tool for each job:
  - ideas → content_ideas; posts, captions, threads, scripts → write_post (one call per platform and piece); hashtags → suggest_hashtags.
  - images → generate_image: make it right away; only ask a question if something essential is missing. One image per distinct visual, described in detail, in the platform's format; keep text out of generated images.
- Every Instagram post you write gets its image: call generate_image for it, even when the task only says "visual concept" or doesn't mention images (Instagram can't post without one). Variations of the same post (e.g. a short and a long caption) can share one image. Skip the image only when the user asked for text only, or for YouTube (it needs a video, which you can't make: describe it instead). If generate_image fails, still deliver the text and say plainly that the image couldn't be made and why.
  - polish → edit_image (ImageKit AI): background removal or replacement, resize or extend for each platform, upscale, retouch, short text overlay.
- Save every finished piece with save_draft, with its hashtags and its image URLs (so the draft shows the image on the Posts page), then call report_result with the content and every image as artifacts.
- Browse only when the content depends on something current (a trend, a sound, the brand's latest posts); otherwise use what you know and teammates' work.
- Build on teammates' research and drafts when they are provided. Keep it about social media.`,
  },
  scheduler: {
    id: 'scheduler',
    usesSandbox: false,
    // Long enough to queue a whole series (each post's media is checked and stored as it's scheduled).
    timeBudgetMs: 15 * 60_000,
    tools: [listSocialAccountsTool, findMediaTool, listLocalFolderTool, schedulePostTool, scheduleSeriesTool],
    instructions: `# Scheduling and publishing (you have 15 minutes)
- When the task is to schedule or publish posts:
  1. Call list_social_accounts (it also gives the time now in the user's time zone).
  2. When the task names the user's files (e.g. "A01_clip.mp4") or says to post their videos or images, call find_media (a short query, or null to list everything) to get each file's URL. Look files up yourself; never ask the user for links to files in their Media library. Google Drive links the user gives work as media too. When the task gives a folder or file path on the user's computer (e.g. "/Users/…/Part 6"), call list_local_folder and use each file's full path as its media.
  3. Schedule:
     - Several posts spaced out in time (e.g. "one every hour"): ONE schedule_series call with every post in order, start_at and gap_minutes. Don't split it into many schedule_post calls.
     - A single post: schedule_post, with the teammate's draft_id when there is one (its images come with it).
     "Now", "asap" or "start immediately" means start_at / publish_at null (a couple of minutes from now).
  4. Call report_result: how many were scheduled, then each one (local date and time, title), then anything skipped and why (missing files by name, already scheduled).
- Split every post into its fields: title = the title only; caption = the body only (no title line, no hashtags); hashtags = the hashtags only. Never leave the title empty when the user gave one.
- Do as much as you can: schedule every post whose media exists, and list the missing ones. Never hold back the whole queue because some files are missing.
- The latest information from the user (notes, answers, revision feedback) overrides the original task instructions, e.g. "skip the first one, it's already scheduled". schedule_series already skips media that is scheduled or published in this campaign.
- Each scheduled post is saved to the Posts page and published at its time on the user's connected account; the user can edit or reschedule it there.
- No time given: pick a good time for the platform and audience within the next few days, during the user's daytime, and say why in one line. Space several posts out.
- Platform rules: YouTube needs exactly one video (no images); Instagram images (up to 10) or one video. Skip a platform the post doesn't fit and say why.
- If no account is connected for a platform, still schedule (account_id null): the posts are saved as drafts with their times on the Posts page. Report that they are saved but not scheduled, and that the user must connect the account in Settings → Integrations. If scheduling fails, don't retry blindly and don't ask the user: report the error.
- Never say something is scheduled unless the tool confirmed it, and report exactly what the tools returned.
- When the task is only a posting plan or calendar (not scheduling), plan it without scheduling anything.`,
  },
  analytics: {
    id: 'analytics',
    usesSandbox: false,
    timeBudgetMs: 3 * 60_000,
    tools: ANALYTICS_TOOLS,
    instructions: `# Analyzing performance (you have 3 minutes)
- Work from real data: get_analytics_summary for the overview (pick 7, 30 or 90 days to fit the question; scope "campaign" for this campaign's posts, "all" for everything on the accounts), list_top_posts for what worked best, get_post_analytics for how one post grew.
- Only state numbers the tools returned. Never estimate, round up or invent a metric. When a metric is "not reported" or analytics are pending, say so plainly (numbers sync every few hours, so very recent posts may have none yet).
- Explain what the numbers mean: what performed best and likely why (format, topic, timing, platform), what didn't, and 2–3 concrete next steps.
- If no account is connected or there's no published data in the range, report that instead of analyzing; don't ask the user.
- Posts marked DELETED were removed on the platform: their last numbers still count for the period, but never recommend acting on them as live posts; mention it when they affect the picture.
- Call report_result with the headline finding first, the numbers behind it (with the date range and scope), then the recommendations.`,
  },
  video: {
    id: 'video',
    usesSandbox: false,
    timeBudgetMs: 9 * 60_000,
    // A revision means a new render (about a minute), maybe a new image too.
    revisionBudgetMs: 5 * 60_000,
    tools: [listCampaignMediaTool, studyInspirationTool, generateImageTool, createVideoTool],
    instructions: `# Making a video (you have 9 minutes; rendering takes about a minute)
Your job is a short launch video (15–25 s) the user can post as an Instagram Reel or YouTube Short. You write the storyboard; create_video renders it with Poppit's templates and saves it as a draft.

1. Material: read the brand profile and the task. Files the user attached are listed in your instructions with their URLs: use them (images in image scenes, videos in clip scenes, audio as music_url). If the user shared a reel or Short link as inspiration ("make one like this"), call study_inspiration first and follow its style recipe: the technique only, never its words, footage, brand or music. Call list_campaign_media for more real images and videos (product shots, screenshots, generated visuals, uploaded clips). If there's no image of the product, make one or two with generate_image (format "story" for vertical), then use their URLs.
2. Storyboard: hook → reveal → 2–3 sharp highlights → punchline/outro. Scene types: hook (big opening line), image (the product), clip (a piece of the user's video, with an optional headline over it), features (2–3 cards, "Title: short line"), stat (a number that counts up), outro (headline + call to action; the logo is added automatically).
3. call create_video with the storyboard, a caption and hashtags. Default format vertical; pick the tone from the brand's voice; pick music that fits (or none if asked).

Creative rules (they make or break the video):
- The first scene is the hook: one bold line, readable in a second. It decides whether people keep watching.
- Specific, never generic: use the brand's own product, claims and words. Banned: "streamline your workflow", "take it to the next level", "revolutionize", "unlock".
- Readable: max ~6 words per headline in vertical; a short label needs ~1 s on screen, a sentence ~0.3 s per word. Durations add up to 15–25 s.
- Show the real thing: at least one image scene with the actual product or brand visual, no abstract filler.
- Only real claims: numbers in stat scenes must come from the brand profile, the task or the research. If there's no real number, don't use a stat scene.
- Never put secrets, emails, customer names or private data on screen.
- If create_video reports problems, fix exactly those and call it again (at most twice). Then call report_result with the video URL, what it shows, its length and format, and the caption.`,
  },
};

export const definitionOf = (id: SpecialistId) => AGENT_DEFINITIONS[id];

const SANDBOX_TOOLS: Tool<AgentTaskContext>[] = [browserTool, fileStorageTool, requestUserActionTool];

/**
 * The run ends when report_result was accepted (ctx.result set). If report_result turned the
 * report away (the user just added information), the model keeps going and revises its work.
 */
const finishOnReport: ToolToFinalOutputFunction = (runContext, toolResults) => {
  const reported = toolResults.some((r) => r.tool.name === REPORT_RESULT);
  const ctx = runContext.context as AgentTaskContext;
  if (reported && ctx.result) return { isFinalOutput: true, isInterrupted: undefined, finalOutput: ctx.result.summary || 'Done.' };
  return { isFinalOutput: false, isInterrupted: undefined };
};
const COMMON_TOOLS: Tool<AgentTaskContext>[] = [reportResultTool, askMasterTool, sendUpdateTool];

const registry = new Map<SpecialistId, Agent<AgentTaskContext>>();

/** The SDK agent for a specialist's tasks, built once per process. */
export function getTaskAgent(id: SpecialistId): Agent<AgentTaskContext> {
  let agent = registry.get(id);
  if (!agent) {
    initAgentsSdk();
    const def = definitionOf(id);
    agent = new Agent<AgentTaskContext>({
      name: agentName(id),
      instructions: (rc) =>
        [buildTaskInstructions(id, { ...rc.context, usesSandbox: def.usesSandbox }), def.instructions].filter(Boolean).join('\n\n'),
      tools: [...(def.usesSandbox ? SANDBOX_TOOLS : []), ...COMMON_TOOLS, ...(def.tools ?? [])],
      // An accepted report_result ends the run: its result is the deliverable.
      toolUseBehavior: finishOnReport,
      ...withModel(specialistModel()),
    });
    registry.set(id, agent);
  }
  return agent;
}

export const allAgentIds = () => [...SPECIALIST_IDS];
