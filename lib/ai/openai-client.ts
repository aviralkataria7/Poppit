import 'server-only';
import OpenAI from 'openai';
import { setTracingDisabled } from '@openai/agents';

// OpenAI clients, one per API key. There is deliberately no default client: every model call
// uses the key of the user whose work is running (lib/integrations/ai-keys), so the server's own
// OPENAI_API_KEY is never used for anyone but the app owner.
//
// Optional env:
//   OPENAI_AGENT_MODEL       model for OpenAI agents (defaults to the Agents SDK default model)
//   OPENAI_AGENTS_TRACING    set to "true" to send traces to the OpenAI dashboard

let initialized = false;

/** One-time Agents SDK setup. Traces include conversation content, so they stay off unless enabled. */
export function initAgentsSdk() {
  if (initialized) return;
  initialized = true;
  setTracingDisabled(process.env.OPENAI_AGENTS_TRACING !== 'true');
}

const clients = new Map<string, OpenAI>();

/** The OpenAI client for an API key (cached). */
export function openaiClientFor(apiKey: string): OpenAI {
  let client = clients.get(apiKey);
  if (!client) {
    client = new OpenAI({ apiKey, maxRetries: 2, timeout: 60_000 });
    if (clients.size > 200) clients.clear();
    clients.set(apiKey, client);
  }
  return client;
}

/** Model used by OpenAI agents; undefined lets the Agents SDK pick its default. */
export const AGENT_MODEL = process.env.OPENAI_AGENT_MODEL || undefined;
