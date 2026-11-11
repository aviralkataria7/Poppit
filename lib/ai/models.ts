import 'server-only';
import OpenAI from 'openai';
import { OpenAIChatCompletionsModel, OpenAIResponsesModel, getDefaultModel, type Model, type ModelRequest, type ModelResponse, type StreamEvent } from '@openai/agents';
import { AGENT_MODEL, getOpenAIClient } from './openai-client';

// Which model each agent uses ("mixed" setup):
//   Master Agent (planning, reviews)        OpenAI (OPENAI_AGENT_MODEL or the SDK default)
//   Specialists (tasks, chats, writing)     Google Gemini's free tier when GEMINI_API_KEY is set,
//                                           through Gemini's OpenAI-compatible endpoint; OpenAI otherwise
//
// Free tiers have daily and per-minute limits. When a Gemini call fails before it has produced
// anything (rate limit, outage, an unsupported request), the same call goes to OpenAI instead, so
// a task never fails just because the free quota ran out.
//
// Env: GEMINI_API_KEY (free key from Google AI Studio), GEMINI_AGENT_MODEL (default gemini-2.5-flash)

const GEMINI_OPENAI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/';

const warned = new Set<string>();
function warnOnce(key: string, message: string) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(message);
}

/** Tries `primary`; on an error before any output, runs the same request on `backup`. */
class FallbackModel implements Model {
  constructor(
    private readonly primary: Model,
    private readonly backup: Model,
    private readonly label: string,
  ) {}

  private note(error: unknown) {
    const status = (error as { status?: number })?.status;
    warnOnce(`${this.label}-${status ?? 'error'}`, `${this.label} failed (${status ?? (error instanceof Error ? error.message.slice(0, 120) : 'error')}); using OpenAI for this call.`);
  }

  async getResponse(request: ModelRequest): Promise<ModelResponse> {
    try {
      return await this.primary.getResponse(request);
    } catch (error) {
      if (request.signal?.aborted) throw error;
      this.note(error);
      return this.backup.getResponse(request);
    }
  }

  async *getStreamedResponse(request: ModelRequest): AsyncIterable<StreamEvent> {
    let started = false;
    try {
      for await (const event of this.primary.getStreamedResponse(request)) {
        started = true;
        yield event;
      }
    } catch (error) {
      // Part of the answer was already shown: switching models now would repeat it.
      if (started || request.signal?.aborted) throw error;
      this.note(error);
      yield* this.backup.getStreamedResponse(request);
    }
  }
}

let specialist: Model | null = null;

/** The model for specialist agents: Gemini (with OpenAI fallback) when configured, else OpenAI. */
export function specialistModel(): Model | string | undefined {
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey) return AGENT_MODEL;
  if (!specialist) {
    const gemini = new OpenAIChatCompletionsModel(
      new OpenAI({ apiKey: geminiKey, baseURL: GEMINI_OPENAI_BASE_URL, maxRetries: 1, timeout: 60_000 }),
      process.env.GEMINI_AGENT_MODEL || 'gemini-2.5-flash',
    );
    const openai = new OpenAIResponsesModel(getOpenAIClient(), AGENT_MODEL || getDefaultModel());
    specialist = new FallbackModel(gemini, openai, 'Gemini');
  }
  return specialist;
}

/** Spread into an Agent config: `{ model }` when one is set. */
export const withModel = (model: Model | string | undefined) => (model ? { model } : {});
