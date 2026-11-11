import 'server-only';
import { tool } from '@openai/agents';
import { z } from 'zod';
import { addEvent } from '@/lib/orchestration/store';
import { ARTIFACT_TYPES, type ArtifactDraft } from '@/lib/orchestration/types';
import { consultMaster } from '@/lib/ai/master-review';
import { computerFeatures } from '@/lib/sandbox/computer';
import { ctxOf } from '../context';
import { reportStep } from '../sandbox-access';
import { pendingUpdates } from '../guidance';

// Tools every agent has for talking to the rest of the system:
//   request_user_action  pause for the user (needs approval, so the run is interrupted and saved)
//   report_result        hand the structured result and artifacts to the Master Agent (ends the run)
//   ask_master           ask the Master Agent a question (it may pass it to the user)
//   send_update          a progress note to the Master Agent

export const REPORT_RESULT = 'report_result';

const userActionParams = z.object({
  kind: z.enum(['login', 'captcha', 'confirm', 'other']),
  reason: z.string().describe('What the user needs to do, e.g. "Log in to Instagram so I can read your insights."'),
  url: z.string().nullable().describe('The page the user should use, if any (already open in the computer).'),
});

export type UserActionRequest = z.infer<typeof userActionParams>;

export const requestUserActionTool = tool({
  name: 'request_user_action',
  description:
    'Pause and ask the user to do something on the campaign computer that you must not do yourself: log in, solve a captcha, or confirm something. Open the page first. The user takes over the screen, then tells you when they are done.',
  parameters: userActionParams,
  // Only when the user can see the browser (E2B stream, or a Chrome window on this machine).
  isEnabled: () => computerFeatures().userAction,
  // Always interrupts the run: the orchestration saves it, pauses the sandbox and asks the user.
  needsApproval: true,
  execute: async ({ reason }, runContext) => {
    // Runs only after the user pressed "Done" and the run was resumed.
    await reportStep(ctxOf(runContext), 'Continuing after your action');
    return `The user says they finished: "${reason}". Take a screenshot to confirm, then continue the task.`;
  },
});

const reportParams = z.object({
  summary: z.string().describe('One or two sentences: what you did and the key outcome.'),
  details: z.string().describe('The full deliverable for the user (markdown).'),
  data_json: z.string().nullable().describe('Optional structured data as a JSON string (e.g. a list of posts with times).'),
  artifacts: z
    .array(
      z.object({
        type: z.enum(ARTIFACT_TYPES),
        name: z.string(),
        url: z.string().nullable().describe('Permanent URL (from generate_image or file_storage upload).'),
        sandbox_path: z.string().nullable().describe('Where the file is in /campaign, if it is a file.'),
        mime_type: z.string().nullable(),
        metadata: z.array(z.object({ key: z.string(), value: z.string() })).describe('Extra facts, e.g. platform, size, prompt.'),
      }),
    )
    .describe('Images, files and links you produced. Empty if none.'),
});

export const reportResultTool = tool({
  name: REPORT_RESULT,
  description: 'Finish the task: send your result and any artifacts to the Master Agent. Call this exactly once, as your last step.',
  parameters: reportParams,
  execute: async (args, runContext) => {
    const ctx = ctxOf(runContext);
    // Information the user added while the agent worked must be in the result: send it back first.
    const updates = await pendingUpdates(ctx, true);
    if (updates) {
      return `Not sent yet. ${updates}\n\nUpdate your work to reflect this, then call report_result again.`;
    }
    let data: unknown = null;
    if (args.data_json) {
      try {
        data = JSON.parse(args.data_json);
      } catch {
        data = args.data_json;
      }
    }
    const artifacts: ArtifactDraft[] = args.artifacts.map((a) => ({
      type: a.type,
      name: a.name,
      url: a.url,
      sandboxPath: a.sandbox_path,
      mimeType: a.mime_type,
      metadata: Object.fromEntries(a.metadata.map((m) => [m.key, m.value])),
    }));
    // Generated images always come back, even if the agent forgot to list them.
    for (const g of ctx.generated) if (!artifacts.some((a) => a.url === g.url)) artifacts.push(g);
    ctx.result = { summary: args.summary, details: args.details, data, artifacts };
    return 'Result sent to the Master Agent.';
  },
});

const MAX_QUESTIONS = 3;
const MAX_UPDATES = 2;
export const WAIT_REPLY = 'The Master Agent is checking with the user. Stop working now and reply with just: WAITING.';

export const askMasterTool = tool({
  name: 'ask_master',
  description: 'Ask the Master Agent one specific question about your task when something essential is unclear.',
  parameters: z.object({ question: z.string().describe('One clear, specific question.') }),
  execute: async ({ question }, runContext) => {
    const ctx = ctxOf(runContext);
    if (ctx.escalation) return WAIT_REPLY;
    if (ctx.questions >= MAX_QUESTIONS) return 'You have asked enough questions. Make sensible assumptions, state them briefly, and finish the task.';
    ctx.questions++;
    const { uid, task } = ctx;
    await addEvent(uid, { planId: task.planId, taskId: task.id, type: 'question', from: task.agentType, to: 'master', text: question, status: null });

    const reply = await consultMaster({ settings: ctx.settings, goal: ctx.goal, task, question, finished: ctx.finished });
    if (reply.kind === 'escalate') {
      ctx.escalation = reply.question;
      await addEvent(uid, { planId: task.planId, taskId: task.id, type: 'escalated', from: 'master', to: 'user', text: reply.question, status: null });
      return WAIT_REPLY;
    }
    await addEvent(uid, { planId: task.planId, taskId: task.id, type: 'answer', from: 'master', to: task.agentType, text: reply.answer, status: null });
    return `Master Agent: ${reply.answer}`;
  },
});

export const sendUpdateTool = tool({
  name: 'send_update',
  description: 'Send the Master Agent a short progress update. Optional; use at most once or twice.',
  parameters: z.object({ message: z.string().describe('One or two sentences on progress.') }),
  execute: async ({ message }, runContext) => {
    const ctx = ctxOf(runContext);
    if (ctx.updates >= MAX_UPDATES) return 'Noted. No more updates needed; finish the task.';
    ctx.updates++;
    await reportStep(ctx, message);
    const { task } = ctx;
    await addEvent(ctx.uid, { planId: task.planId, taskId: task.id, type: 'update', from: task.agentType, to: 'master', text: message, status: null });
    return 'Update sent to the Master Agent.';
  },
});
