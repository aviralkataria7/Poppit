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
import { AiKeysMissingError } from '@/lib/integrations/ai-keys';
import { attachmentLines, listChatMessages, newChatMessageId, saveChatMessage } from '@/lib/agent-chats';
import { MAX_DOCUMENTS_CHARS, MAX_DOCUMENT_CHARS, documentLines } from '@/lib/chat-documents';
import { imagekitUrlEndpoint } from '@/lib/storage/imagekit';
import { driveIdOf } from '@/lib/drive/links';
import { isUsersDriveFile } from '@/lib/drive/files';
import { listRecentPlans } from '@/lib/orchestration/store';
import { MASTER_ID, isChatAgentId } from '@/lib/orchestration/types';
import { isValidTimeZone } from '@/lib/orchestration/repeat';
import { listCampaignPosts } from '@/lib/posts/store';
import type { MessageDocument } from '@/lib/chat-documents';

/**
 * How the campaign's latest posts were spaced, in words the Master Agent can reuse when the user
 * asks for new posts "the same way as before" (the spacing may have been set on the Posts page or
 * changed after the plan that made them, so the old plans alone can mislead).
 */
async function postingPattern(uid: string, campaignId: string | null, timeZone: string): Promise<string | null> {
  if (!campaignId) return null;
  const times = (await listCampaignPosts(uid, campaignId))
    .filter((p) => p.status === 'published' || p.status === 'scheduled')
    .map((p) => (p.status === 'published' ? p.publishedAt : p.scheduledAt) ?? 0)
    .filter((t) => t > 0)
    .sort((a, b) => b - a)
    .slice(0, 20);
  if (times.length < 3) return null;
  const gaps = times.slice(1).map((t, i) => times[i] - t).sort((a, b) => a - b);
  const minutes = Math.max(1, Math.round(gaps[Math.floor(gaps.length / 2)] / 60_000));
  const every = minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} minutes`;
  const at = (t: number) => new Date(t).toLocaleString('en-US', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return `The campaign's latest ${times.length} posts went out (or are queued) about every ${every}, the newest at ${at(times[0])}.`;
}

/** Text files from the current message, or else from the user's latest message that had some (a few messages back at most). */
function recentDocuments(current: MessageDocument[], past: { from: string; documents?: MessageDocument[] }[]): MessageDocument[] {
  if (current.length) return current;
  return [...past].reverse().slice(0, 6).find((m) => m.from === 'user' && m.documents?.length)?.documents ?? [];
}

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
// Text-file contents from earlier messages sent with each request (the new message's files always go).
const MAX_HISTORY_DOCUMENT_CHARS = 150_000;

const bodySchema = z.object({
  text: z.string().trim().max(MAX_MESSAGE_CHARS),
  /** Files the user attached (already uploaded to the user's ImageKit folder). */
  attachments: z
    .array(z.object({ type: z.enum(['image', 'video', 'audio']), url: z.string().url().max(1000), name: z.string().max(200) }))
    .max(6)
    .optional(),
  /** Text files the user attached, read in the browser (their contents, not a link). */
  documents: z
    .array(z.object({ name: z.string().trim().min(1).max(200), text: z.string().max(MAX_DOCUMENT_CHARS) }))
    .max(6)
    .refine((docs) => docs.reduce((n, d) => n + d.text.length, 0) <= MAX_DOCUMENTS_CHARS)
    .optional(),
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
  // Only files in our own ImageKit storage (uploaded through Poppit), or Google Drive files the user
  // added through Poppit (a reference; the file stays in their Drive), are accepted.
  const ikBase = (() => {
    try {
      return imagekitUrlEndpoint();
    } catch {
      return null;
    }
  })();
  const checked = await Promise.all(
    (parsed.data.attachments ?? []).map(async (a) => {
      if (ikBase && a.url.startsWith(`${ikBase}/`)) return a;
      const driveId = driveIdOf(a.url);
      return driveId && (await isUsersDriveFile(user.uid, driveId).catch(() => false)) ? a : null;
    }),
  );
  const attachments = checked.filter((a): a is NonNullable<typeof a> => a !== null);
  const documents = (parsed.data.documents ?? []).filter((d) => d.text.trim());
  if (attachments.length + documents.length > 6) return Response.json({ error: 'Attach up to 6 files to a message.' }, { status: 400 });
  if (!text && !attachments.length && !documents.length) return Response.json({ error: 'Write a message or attach a file.' }, { status: 400 });
  // The time zone picked in Settings → Profile wins; otherwise the browser's.
  const profileZone = await getProfileTimeZone(user.uid).catch(() => null);
  const timeZone = profileZone && isValidTimeZone(profileZone) ? profileZone : parsed.data.timeZone && isValidTimeZone(parsed.data.timeZone) ? parsed.data.timeZone : 'UTC';
  const sentAt = Date.now();
  // Each campaign has its own chats and plans, so a new campaign starts fresh.
  let campaign: Awaited<ReturnType<typeof getActiveCampaign>>;
  try {
    campaign = await getActiveCampaign(user.uid);
  } catch (error) {
    console.error(`Loading the campaign for "${roleId}" failed:`, error);
    return Response.json({ error: 'The agent could not reply right now. Please try again.' }, { status: 502 });
  }
  const campaignId = campaign?.id ?? null;
  const userMessageId = newChatMessageId(user.uid, campaignId, roleId);
  const replyMessageId = newChatMessageId(user.uid, campaignId, roleId);

  let past: Awaited<ReturnType<typeof listChatMessages>>['messages'];
  let plans: Awaited<ReturnType<typeof listRecentPlans>>;
  try {
    [{ messages: past }, plans] = await Promise.all([
      listChatMessages(user.uid, campaignId, roleId, { limit: MAX_CONTEXT_MESSAGES - 1 }),
      listRecentPlans(user.uid, CONTEXT_PLANS, campaignId),
    ]);
  } catch (error) {
    console.error(`Loading chat context for "${roleId}" failed:`, error);
    return Response.json({ error: 'The agent could not reply right now. Please try again.' }, { status: 502 });
  }

  // The agent's greeting opens every chat in the UI, so it opens the model's history too.
  const greeting = (roleId === MASTER_ID ? MASTER_ROLE : AGENT_ROLES.find((r) => r.id === roleId))?.greeting;
  // Text files from earlier messages are resent while they fit a budget, newest first; older ones
  // are named only, so one long chat can't grow every request without bound.
  let docBudget = MAX_HISTORY_DOCUMENT_CHARS;
  const pastDocs = new Map(
    [...past].reverse().map((m) => {
      if (!m.documents?.length) return [m.id, ''];
      const size = m.documents.reduce((n, d) => n + d.text.length, 0);
      if (size <= docBudget) {
        docBudget -= size;
        return [m.id, documentLines(m.documents)];
      }
      docBudget = 0;
      return [m.id, `\n\n(Earlier the user attached ${m.documents.map((d) => `"${d.name}"`).join(', ')}; the contents are no longer available here. Ask them to attach it again if you need it.)`];
    }),
  );
  const history: ChatTurn[] = [
    ...(greeting ? [{ role: 'assistant' as const, content: greeting }] : []),
    ...past.map((m) => ({ role: m.from === 'user' ? ('user' as const) : ('assistant' as const), content: m.from === 'user' ? `${m.text}${attachmentLines(m.attachments)}${pastDocs.get(m.id) ?? ''}` : m.text })),
    { role: 'user', content: `${text || '(no message)'}${attachmentLines(attachments)}${documentLines(documents)}` },
  ];

  let stream: ReadableStream<string>;
  try {
    const campaignName = campaign?.name ?? null;
    const brand = await getCampaignBrand(campaign?.id).catch(() => null);
    const userName = user.name ?? null;
    if (roleId === MASTER_ID) {
      const pattern = await postingPattern(user.uid, campaign?.id ?? null, timeZone).catch(() => null);
      stream = await streamMasterReply(
        history,
        { uid: user.uid, campaignId: campaign?.id ?? null, campaignName, userName, settings, timeZone, plans, createdPlans: [], brand, documents: recentDocuments(documents, past), postingPattern: pattern },
        request.signal,
      );
    } else {
      // The specialist knows its recent assignments, so the user can ask about its work.
      const tasks = plans.flatMap((p) => p.tasks.filter((t) => t.agentType === roleId).map((t) => ({ title: t.title, status: t.status, goal: p.goal })));
      stream = await streamAgentReply(roleId, history, { settings, campaignName, userName, tasks, brand }, request.signal, user.uid);
    }
    // Save the user's message once the agent has accepted it, so a failed send leaves no trace.
    await saveChatMessage(user.uid, campaignId, roleId, { id: userMessageId, from: 'user', text, at: sentAt, ...(attachments.length ? { attachments } : {}), ...(documents.length ? { documents } : {}) });
  } catch (error) {
    if (error instanceof AiKeysMissingError) return Response.json({ error: error.message, needsKeys: true }, { status: 409 });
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
      await saveChatMessage(user.uid, campaignId, roleId, { id: replyMessageId, from: 'agent', text: reply, at: Math.max(Date.now(), sentAt + 1) });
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
