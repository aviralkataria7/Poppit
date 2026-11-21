import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from './firebase-admin';
import type { MessageDocument } from './chat-documents';

// Server-only storage for chats with the AI agents. Each campaign has its own conversation with
// each agent, so a new campaign starts with empty chats:
//
//   users/{uid}/campaignChats/{campaignId}/agents/{agentId}/messages/{messageId}
//     { from, text, createdAt, kind?, planId?, attachments? }
//
// (Chats from before campaigns had their own are kept in users/{uid}/agentChats/{agentId}/messages
// and no longer shown.)
//
// `agentId` is a specialist id or "master". The Master Agent also posts here on its own when a
// plan finishes or needs the user (`kind` says which). Delivery errors are shown only in the UI
// and never stored.

/** What a message is about, beyond ordinary chat. Plain chat messages have no kind. */
export type MessageKind = 'summary' | 'clarification' | 'problem' | 'note' | 'artifact';

/** A file shown with a message: a preview of something an agent made, or a file the user attached. */
export type MessageAttachment = { type: 'image' | 'video' | 'audio'; url: string; name: string };

/** The attachments as lines the agents read ("[Attached image] name: url"). */
export const attachmentLines = (attachments: MessageAttachment[] | undefined) =>
  attachments?.length
    ? `\n\nFiles the user attached:\n${attachments.map((a) => `- ${a.type} "${a.name}"${/drive\.google\.com/.test(a.url) ? ' (in their Google Drive; use the link as is)' : ''}: ${a.url}`).join('\n')}`
    : '';

export type { MessageDocument };

export type StoredMessage = {
  id: string;
  from: 'user' | 'agent';
  text: string;
  /** Milliseconds since the epoch. */
  at: number;
  kind?: MessageKind;
  planId?: string;
  attachments?: MessageAttachment[];
  documents?: MessageDocument[];
};

/** Messages per page when the chat loads and each time the user scrolls up for more. */
export const CHAT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 50;

/** Where a campaign's chats live (deleted with the campaign). */
export const campaignChatsRef = (uid: string, campaignId: string) => getAdminDb().collection('users').doc(uid).collection('campaignChats').doc(campaignId);

function messagesRef(uid: string, campaignId: string | null, agentId: string) {
  // No campaign (shouldn't happen: the app always has an active one): a separate "none" thread.
  return campaignChatsRef(uid, campaignId || 'none').collection('agents').doc(agentId).collection('messages');
}

function toMessage(doc: FirebaseFirestore.QueryDocumentSnapshot): StoredMessage {
  const d = doc.data();
  return {
    id: doc.id,
    from: d.from === 'user' ? 'user' : 'agent',
    text: typeof d.text === 'string' ? d.text : '',
    at: d.createdAt?.toMillis?.() ?? 0,
    ...(d.kind ? { kind: d.kind } : {}),
    ...(d.planId ? { planId: d.planId } : {}),
    ...(Array.isArray(d.attachments) && d.attachments.length ? { attachments: d.attachments } : {}),
    ...(Array.isArray(d.documents) && d.documents.length ? { documents: d.documents } : {}),
  };
}

/**
 * One page of a conversation, oldest first: the latest `limit` messages, or the `limit` messages
 * just before the message `before` (an id from an earlier page). `hasMore` says whether older
 * messages exist.
 */
export async function listChatMessages(
  uid: string,
  campaignId: string | null,
  agentId: string,
  { before, limit = CHAT_PAGE_SIZE }: { before?: string; limit?: number } = {},
): Promise<{ messages: StoredMessage[]; hasMore: boolean }> {
  const ref = messagesRef(uid, campaignId, agentId);
  const size = Math.min(Math.max(1, limit), MAX_PAGE_SIZE);

  let query = ref.orderBy('createdAt', 'desc');
  if (before) {
    const cursor = await ref.doc(before).get();
    if (!cursor.exists) return { messages: [], hasMore: false };
    query = query.startAfter(cursor);
  }

  // Fetch one extra to learn whether there is another page without a second query.
  const snap = await query.limit(size + 1).get();
  const docs = snap.docs.slice(0, size);
  return { messages: docs.map(toMessage).reverse(), hasMore: snap.docs.length > size };
}

/** A fresh message id, for saving a message later under an id the client already knows. */
export function newChatMessageId(uid: string, campaignId: string | null, agentId: string): string {
  return messagesRef(uid, campaignId, agentId).doc().id;
}

/** Saves one message. `at` defaults to now; `id` defaults to a new one. */
export async function saveChatMessage(
  uid: string,
  campaignId: string | null,
  agentId: string,
  message: { from: 'user' | 'agent'; text: string; at?: number; id?: string; kind?: MessageKind; planId?: string; attachments?: MessageAttachment[]; documents?: MessageDocument[] },
) {
  const ref = message.id ? messagesRef(uid, campaignId, agentId).doc(message.id) : messagesRef(uid, campaignId, agentId).doc();
  await ref.set({
    from: message.from,
    text: message.text,
    createdAt: message.at ? Timestamp.fromMillis(message.at) : Timestamp.now(),
    ...(message.kind ? { kind: message.kind } : {}),
    ...(message.planId ? { planId: message.planId } : {}),
    ...(message.attachments?.length ? { attachments: message.attachments.slice(0, 12) } : {}),
    ...(message.documents?.length ? { documents: message.documents.slice(0, 6) } : {}),
  });
}
