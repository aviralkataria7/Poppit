import 'server-only';
import { specialistModel, withModel } from '@/lib/ai/models';
import { Agent, type Tool, type ToolToFinalOutputFunction } from '@openai/agents';
import { getOpenAIClient } from '@/lib/ai/openai-client';
import { buildTaskInstructions } from '@/lib/ai/agent-instructions';
import { agentName } from '@/lib/ai/master-review';
import { SPECIALIST_IDS, type SpecialistId } from '@/lib/orchestration/types';
import type { AgentTaskContext } from './context';
import { fileStorageTool } from './tools/files';
import { editImageTool, generateImageTool } from './tools/image';
import { browserTool } from './tools/browser';
import { platformSearchTool, saveResearchTool } from './tools/research';
import { contentIdeasTool, saveDraftTool, suggestHashtagsTool, writePostTool } from './tools/content';
import { listSocialAccountsTool, schedulePostTool } from './tools/publishing';
import { ANALYTICS_TOOLS } from './tools/analytics';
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
  - images → generate_image (Gemini): when the task or the user asks for an image, make it right away; only ask a question if something essential is missing. One image per distinct visual, described in detail, in the platform's format; keep text out of generated images.
  - polish → edit_image (ImageKit AI): background removal or replacement, resize or extend for each platform, upscale, retouch, short text overlay.
- Save every finished piece with save_draft (with its hashtags and image URLs), then call report_result with the content and every image as artifacts.
- Browse only when the content depends on something current (a trend, a sound, the brand's latest posts); otherwise use what you know and teammates' work.
- Build on teammates' research and drafts when they are provided. Keep it about social media.`,
  },
  scheduler: {
    id: 'scheduler',
    usesSandbox: false,
    timeBudgetMs: 3 * 60_000,
    tools: [listSocialAccountsTool, schedulePostTool],
    instructions: `# Scheduling and publishing (you have 3 minutes)
- When the task is to schedule or publish posts:
  1. Call list_social_accounts (it also gives the time now in the user's time zone).
  2. Call schedule_post once per post, with the teammate's draft_id when there is one (its images come with it), the right account for each platform, and publish_at. "Now", "asap" or "publish it" means publish_at null (it goes out in a couple of minutes).
  3. Call report_result listing what was scheduled: platform, account, local date and time, and the post.
- Each scheduled post is saved to the Posts page and published at its time on the user's connected account; the user can edit or reschedule it there.
- No time given: pick a good time for the platform and audience within the next few days, during the user's daytime, and say why in one line. Space several posts out.
- Platform rules: YouTube needs exactly one video (no images); Instagram images (up to 10) or one video. Skip a platform the post doesn't fit and say why.
- If no account is connected for a platform, still call schedule_post (account_id null): the post is saved as a draft with its time on the Posts page. Report that it is saved but not scheduled, and that the user must connect the account in Settings → Integrations. If schedule_post fails, don't retry blindly and don't ask the user: report the error.
- Never say something is scheduled unless schedule_post confirmed it.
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
- Call report_result with the headline finding first, the numbers behind it (with the date range and scope), then the recommendations.`,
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
    getOpenAIClient(); // registers the shared client before the first run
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
