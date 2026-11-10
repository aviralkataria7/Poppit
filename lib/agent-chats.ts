import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from './firebase-admin';

// Server-only storage for chats with the AI agents. Each user has one ongoing conversation per
// agent, stored newest-last in:
//
//   users/{uid}/agentChats/{agentId}/messages/{messageId}  { from, text, createdAt, kind?, planId? }
//
// `agentId` is a specialist id or "master". The Master Agent also posts here on its own when a
// plan finishes or needs the user (`kind` says which). Delivery errors are shown only in the UI
// and never stored.

/** What a message is about, beyond ordinary chat. Plain chat messages have no kind. */
export type MessageKind = 'summary' | 'clarification' | 'problem' | 'note' | 'artifact';

/** An image shown with a message (e.g. a preview of something an agent generated). */
export type MessageAttachment = { type: 'image'; url: string; name: string };

export type StoredMessage = {
  id: string;
  from: 'user' | 'agent';
  text: string;
  /** Milliseconds since the epoch. */
  at: number;
  kind?: MessageKind;
  planId?: string;
  attachments?: MessageAttachment[];
};

/** Messages per page when the chat loads and each time the user scrolls up for more. */
export const CHAT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 50;

function messagesRef(uid: string, agentId: string) {
  return getAdminDb().collection('users').doc(uid).collection('agentChats').doc(agentId).collection('messages');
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
  };
}

/**
 * One page of a conversation, oldest first: the latest `limit` messages, or the `limit` messages
 * just before the message `before` (an id from an earlier page). `hasMore` says whether older
 * messages exist.
 */
export async function listChatMessages(
  uid: string,
  agentId: string,
  { before, limit = CHAT_PAGE_SIZE }: { before?: string; limit?: number } = {},
): Promise<{ messages: StoredMessage[]; hasMore: boolean }> {
  const ref = messagesRef(uid, agentId);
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
export function newChatMessageId(uid: string, agentId: string): string {
  return messagesRef(uid, agentId).doc().id;
}

/** Saves one message. `at` defaults to now; `id` defaults to a new one. */
export async function saveChatMessage(
  uid: string,
  agentId: string,
  message: { from: 'user' | 'agent'; text: string; at?: number; id?: string; kind?: MessageKind; planId?: string; attachments?: MessageAttachment[] },
) {
  const ref = message.id ? messagesRef(uid, agentId).doc(message.id) : messagesRef(uid, agentId).doc();
  await ref.set({
    from: message.from,
    text: message.text,
    createdAt: message.at ? Timestamp.fromMillis(message.at) : Timestamp.now(),
    ...(message.kind ? { kind: message.kind } : {}),
    ...(message.planId ? { planId: message.planId } : {}),
    ...(message.attachments?.length ? { attachments: message.attachments.slice(0, 12) } : {}),
  });
}
