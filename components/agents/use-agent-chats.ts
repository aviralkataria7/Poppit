'use client';

import { useCallback, useRef, useState } from 'react';
import type { MessageAttachment, MessageKind } from '@/lib/agent-chats';
import type { MessageDocument } from '@/lib/chat-documents';

// Client state for the user's saved chats, one per agent. A chat loads its latest page of messages
// when first opened, then older pages on demand (as the user scrolls up). State is kept per agent,
// so switching agents doesn't reload anything. Chats are keyed by agent id ("research", "master"…),
// not by office seat.

export type ChatMessage = {
  id: string;
  from: 'agent' | 'user';
  text: string;
  at: number;
  /** A delivery problem shown in the chat. Never saved or sent to the agent. */
  error?: boolean;
  /** Saved id, for messages sent in this visit (their `id` stays local so React keys don't change). */
  serverId?: string;
  /** Set on messages the Master Agent posts on its own (results, questions) and on notes. */
  kind?: MessageKind;
  planId?: string;
  /** Images shown with the message (previews of generated images). */
  attachments?: MessageAttachment[];
  /** Text files the user attached (their contents). */
  documents?: MessageDocument[];
};

export type ChatState = {
  messages: ChatMessage[];
  /** The latest page: not requested yet, on its way, loaded, or failed. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Whether older saved messages exist beyond what is loaded. */
  hasMore: boolean;
  /** Id of the oldest loaded saved message: where the next older page starts. */
  cursor: string | null;
  olderStatus: 'idle' | 'loading' | 'error';
};

export const EMPTY_CHAT: ChatState = { messages: [], status: 'idle', hasMore: false, cursor: null, olderStatus: 'idle' };

type Page = { messages: ChatMessage[]; hasMore: boolean };

async function fetchPage(agentId: string, before?: string): Promise<Page> {
  const qs = before ? `?before=${encodeURIComponent(before)}` : '';
  const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/messages${qs}`, { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(data?.messages)) throw new Error(typeof data?.error === 'string' ? data.error : 'Could not load this chat.');
  return data as Page;
}

export function useAgentChats() {
  const [chats, setChats] = useState<Record<string, ChatState>>({});
  // Requests in flight, so repeated triggers (effects, scroll events) never double-fetch.
  const inflight = useRef(new Set<string>());

  const update = useCallback((agentId: string, fn: (chat: ChatState) => ChatState) => {
    setChats((all) => ({ ...all, [agentId]: fn(all[agentId] ?? EMPTY_CHAT) }));
  }, []);

  /** Loads the latest page. Sending is disabled until this finishes, so it can replace the list. */
  const load = useCallback(
    async (agentId: string) => {
      const key = `${agentId}:latest`;
      if (inflight.current.has(key)) return;
      inflight.current.add(key);
      update(agentId, (c) => ({ ...c, status: 'loading' }));
      try {
        const page = await fetchPage(agentId);
        update(agentId, (c) => ({
          ...c,
          messages: page.messages,
          status: 'ready',
          hasMore: page.hasMore,
          cursor: page.messages[0]?.id ?? null,
        }));
      } catch {
        update(agentId, (c) => ({ ...c, status: 'error' }));
      } finally {
        inflight.current.delete(key);
      }
    },
    [update],
  );

  /** Loads the page just older than `cursor` and puts it above the loaded messages. */
  const loadOlder = useCallback(
    async (agentId: string, cursor: string) => {
      const key = `${agentId}:older`;
      if (inflight.current.has(key)) return;
      inflight.current.add(key);
      update(agentId, (c) => ({ ...c, olderStatus: 'loading' }));
      try {
        const page = await fetchPage(agentId, cursor);
        update(agentId, (c) => {
          if (c.cursor !== cursor) return { ...c, olderStatus: 'idle' }; // the chat was reloaded meanwhile
          const known = new Set(c.messages.map((m) => m.serverId ?? m.id));
          return {
            ...c,
            messages: [...page.messages.filter((m) => !known.has(m.id)), ...c.messages],
            hasMore: page.hasMore,
            cursor: page.messages[0]?.id ?? c.cursor,
            olderStatus: 'idle',
          };
        });
      } catch {
        update(agentId, (c) => ({ ...c, olderStatus: 'error' }));
      } finally {
        inflight.current.delete(key);
      }
    },
    [update],
  );

  /** Changes the loaded messages locally (sending, streaming replies, error notes). */
  const setMessages = useCallback(
    (agentId: string, fn: (prev: ChatMessage[]) => ChatMessage[]) => update(agentId, (c) => ({ ...c, messages: fn(c.messages) })),
    [update],
  );

  /**
   * Adds saved messages that arrived since the chat loaded, such as results the Master Agent
   * posts when a plan finishes. Messages already shown are recognised by id and skipped.
   */
  const refreshLatest = useCallback(
    async (agentId: string) => {
      const key = `${agentId}:refresh`;
      if (inflight.current.has(key)) return;
      inflight.current.add(key);
      try {
        const page = await fetchPage(agentId);
        update(agentId, (c) => {
          if (c.status !== 'ready') return c;
          const known = new Set(c.messages.map((m) => m.serverId ?? m.id));
          const fresh = page.messages.filter((m) => !known.has(m.id));
          if (fresh.length === 0) return c;
          return { ...c, messages: [...c.messages, ...fresh], cursor: c.cursor ?? page.messages[0]?.id ?? null };
        });
      } catch {
        // Not worth interrupting the user; the next refresh catches up.
      } finally {
        inflight.current.delete(key);
      }
    },
    [update],
  );

  return { chats, load, loadOlder, setMessages, refreshLatest };
}
