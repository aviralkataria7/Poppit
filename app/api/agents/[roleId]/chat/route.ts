import { after } from 'next/server';
import { getProfileTimeZone } from '@/lib/profile';
import { getCampaignBrand } from '@/lib/brand-store';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { AGENT_ROLES, MASTER_ROLE } from '@/lib/agent-roles';
import { AUTONOMY_LEVELS, TONES } from '@/lib/agent-settings';
import { streamAgentReply, type ChatTurn } from '@/lib/ai/agents';
import { streamMasterReply } from '@/lib/ai/master-chat';
import { listChatMessages, newChatMessageId, saveChatMessage } from '@/lib/agent-chats';
import { listRecentPlans } from '@/lib/orchestration/store';
import { MASTER_ID, isChatAgentId } from '@/lib/orchestration/types';
import { isValidTimeZone } from '@/lib/orchestration/repeat';

// POST /api/agents/:roleId/chat — send one message to an AI agent (a specialist or the Master
// Agent). The conversation so far is read from the database (the client only sends the new
// message), the reply streams back as plain text, and both messages are saved to the user's chat
// with that agent. The saved ids come back in X-User-Message-Id and X-Reply-Message-Id.
//
// The Master Agent can plan and assign work from here. Specialists only answer questions in chat;
// they take tasks from the Master Agent alone.

export const runtime = 'nodejs';
export const maxDuration = 60;

// Keep requests small: enough context for a real conversation, bounded cost per request.
const MAX_CONTEXT_MESSAGES = 40;
// Plans shown to the agents as context.
const CONTEXT_PLANS = 5;
const MAX_MESSAGE_CHARS = 4000;

const bodySchema = z.object({
  text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
  /** The user's IANA time zone, so the Master Agent schedules in their local time. */
  timeZone: z.string().max(64).optional(),
  settings: z.object({
    autonomy: z.enum(AUTONOMY_LEVELS),
    tone: z.enum(TONES),
    notify: z.boolean(),
    emojis: z.boolean(),
  }),
});

export async function POST(request: Request, ctx: RouteContext<'/api/agents/[roleId]/chat'>) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });

  const { roleId } = await ctx.params;
  if (!isChatAgentId(roleId)) return Response.json({ error: 'This agent is not available for chat.' }, { status: 404 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid chat request.' }, { status: 400 });
  const { text, settings } = parsed.data;
  // The time zone picked in Settings → Profile wins; otherwise the browser's.
  const profileZone = await getProfileTimeZone(user.uid).catch(() => null);
  const timeZone = profileZone && isValidTimeZone(profileZone) ? profileZone : parsed.data.timeZone && isValidTimeZone(parsed.data.timeZone) ? parsed.data.timeZone : 'UTC';
  const sentAt = Date.now();
  const userMessageId = newChatMessageId(user.uid, roleId);
  const replyMessageId = newChatMessageId(user.uid, roleId);

  let past: Awaited<ReturnType<typeof listChatMessages>>['messages'];
  let campaign: Awaited<ReturnType<typeof getActiveCampaign>>;
  let plans: Awaited<ReturnType<typeof listRecentPlans>>;
  try {
    [{ messages: past }, campaign, plans] = await Promise.all([
      listChatMessages(user.uid, roleId, { limit: MAX_CONTEXT_MESSAGES - 1 }),
      getActiveCampaign(user.uid),
      listRecentPlans(user.uid, CONTEXT_PLANS),
    ]);
  } catch (error) {
    console.error(`Loading chat context for "${roleId}" failed:`, error);
    return Response.json({ error: 'The agent could not reply right now. Please try again.' }, { status: 502 });
  }

  // The agent's greeting opens every chat in the UI, so it opens the model's history too.
  const greeting = (roleId === MASTER_ID ? MASTER_ROLE : AGENT_ROLES.find((r) => r.id === roleId))?.greeting;
  const history: ChatTurn[] = [
    ...(greeting ? [{ role: 'assistant' as const, content: greeting }] : []),
    ...past.map((m) => ({ role: m.from === 'user' ? ('user' as const) : ('assistant' as const), content: m.text })),
    { role: 'user', content: text },
  ];

  let stream: ReadableStream<string>;
  try {
    const campaignName = campaign?.name ?? null;
    const brand = await getCampaignBrand(campaign?.id).catch(() => null);
    const userName = user.name ?? null;
    if (roleId === MASTER_ID) {
      stream = await streamMasterReply(
        history,
        { uid: user.uid, campaignId: campaign?.id ?? null, campaignName, userName, settings, timeZone, plans, createdPlans: [], brand },
        request.signal,
      );
    } else {
      // The specialist knows its recent assignments, so the user can ask about its work.
      const tasks = plans.flatMap((p) => p.tasks.filter((t) => t.agentType === roleId).map((t) => ({ title: t.title, status: t.status, goal: p.goal })));
      stream = await streamAgentReply(roleId, history, { settings, campaignName, userName, tasks, brand }, request.signal);
    }
    // Save the user's message once the agent has accepted it, so a failed send leaves no trace.
    await saveChatMessage(user.uid, roleId, { id: userMessageId, from: 'user', text, at: sentAt });
  } catch (error) {
    console.error(`Agent "${roleId}" failed to start:`, error);
    return Response.json({ error: 'The agent could not reply right now. Please try again.' }, { status: 502 });
  }

  // Save the reply when the stream ends — including a partial reply if it is cut off or the
  // user leaves, so the saved chat matches what they saw. `after` keeps the save alive past
  // the end of the response.
  const { stream: tracked, finished } = collectText(stream);
  after(async () => {
    const reply = await finished;
    if (!reply.trim()) return;
    try {
      await saveChatMessage(user.uid, roleId, { id: replyMessageId, from: 'agent', text: reply, at: Math.max(Date.now(), sentAt + 1) });
    } catch (error) {
      console.error(`Saving reply from "${roleId}" failed:`, error);
    }
  });

  return new Response(tracked.pipeThrough(new TextEncoderStream()), {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-User-Message-Id': userMessageId,
      'X-Reply-Message-Id': replyMessageId,
    },
  });
}

/** Passes a text stream through unchanged and resolves `finished` with everything it carried
 *  once it ends, fails or is cancelled. */
function collectText(source: ReadableStream<string>) {
  const reader = source.getReader();
  let text = '';
  let resolve!: (text: string) => void;
  const finished = new Promise<string>((r) => (resolve = r));

  const stream = new ReadableStream<string>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          resolve(text);
          controller.close();
          return;
        }
        text += value;
        controller.enqueue(value);
      } catch (error) {
        resolve(text);
        controller.error(error);
      }
    },
    cancel(reason) {
      resolve(text);
      return reader.cancel(reason);
    },
  });
  return { stream, finished };
}
