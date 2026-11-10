import 'server-only';
import OpenAI from 'openai';
import { setDefaultOpenAIClient, setTracingDisabled } from '@openai/agents';

// One OpenAI client for the whole server process, shared by every agent. The API key is read from
// OPENAI_API_KEY on the server only; `server-only` makes the build fail if a client component
// ever imports this file.
//
// Optional env:
//   OPENAI_AGENT_MODEL       model for all agents (defaults to the Agents SDK default model)
//   OPENAI_AGENTS_TRACING    set to "true" to send traces to the OpenAI dashboard

let client: OpenAI | null = null;

export function getOpenAIClient(): OpenAI {
  if (client) return client;

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('Missing OPENAI_API_KEY: add it to your server environment.');

  client = new OpenAI({ apiKey, maxRetries: 2, timeout: 60_000 });
  // Every Agent run uses this client unless an agent is given its own model instance.
  setDefaultOpenAIClient(client);
  // Traces include conversation content, so they stay off unless explicitly enabled.
  setTracingDisabled(process.env.OPENAI_AGENTS_TRACING !== 'true');
  return client;
}

/** Model used by every agent; undefined lets the Agents SDK pick its default. */
export const AGENT_MODEL = process.env.OPENAI_AGENT_MODEL || undefined;
