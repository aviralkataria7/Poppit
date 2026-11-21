import 'server-only';
import OpenAI from 'openai';
import { OpenAIChatCompletionsModel, OpenAIResponsesModel, getDefaultModel, type Model, type ModelRequest, type ModelResponse, type StreamEvent } from '@openai/agents';
import { AGENT_MODEL, openaiClientFor } from './openai-client';
import { AiKeysMissingError, currentAiKeys } from '@/lib/integrations/ai-keys';

// Which model each agent uses ("mixed" setup), always with the keys of the user whose work is
// running (lib/integrations/ai-keys; each user connects their own in Settings → Integrations):
//   Master Agent (planning, reviews)        OpenAI (OPENAI_AGENT_MODEL or the SDK default)
//   Specialists (tasks, chats, writing)     Google Gemini, through Gemini's OpenAI-compatible endpoint
//
// Free tiers have daily and per-minute limits. When a Gemini call fails before it has produced
// anything (rate limit, outage, an unsupported request), the same call goes to OpenAI instead, so
// a task never fails just because the free quota ran out.
//
// Env: GEMINI_AGENT_MODEL (default gemini-3.5-flash; gemini-2.5-flash is closed to new keys)

const GEMINI_OPENAI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/';

const warned = new Set<string>();
function warnOnce(key: string, message: string) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(message);
}

/**
 * The request without Gemini's extra fields. Items Gemini produced carry them in `providerData`
 * (e.g. `extra_content` with its thought signatures), and OpenAI rejects them as unknown
 * parameters ("Unknown parameter: 'input[1].extra_content'").
 */
function forBackup(request: ModelRequest): ModelRequest {
  if (typeof request.input === 'string') return request;
  const strip = <T,>(value: T): T => {
    if (!value || typeof value !== 'object' || !('providerData' in value)) return value;
    const { providerData: _drop, ...rest } = value as T & { providerData?: unknown };
    return rest as T;
  };
  const input = request.input.map((item) => {
    const clean = strip(item) as typeof item & { content?: unknown };
    return Array.isArray(clean.content) ? ({ ...clean, content: clean.content.map(strip) } as typeof item) : clean;
  });
  return { ...request, input };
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
      return this.backup.getResponse(forBackup(request));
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
      yield* this.backup.getStreamedResponse(forBackup(request));
    }
  }
}

const openaiModels = new Map<string, Model>();
const geminiModels = new Map<string, Model>();

function cached(map: Map<string, Model>, key: string, make: () => Model): Model {
  let model = map.get(key);
  if (!model) {
    model = make();
    if (map.size > 200) map.clear();
    map.set(key, model);
  }
  return model;
}

const openaiFor = (key: string) => cached(openaiModels, key, () => new OpenAIResponsesModel(openaiClientFor(key), AGENT_MODEL || getDefaultModel()));

/** Gemini with the user's OpenAI key as fallback. */
const geminiFor = (gemini: string, openai: string) =>
  cached(geminiModels, `${gemini}|${openai}`, () => {
    const model = new OpenAIChatCompletionsModel(
      new OpenAI({ apiKey: gemini, baseURL: GEMINI_OPENAI_BASE_URL, maxRetries: 1, timeout: 60_000 }),
      process.env.GEMINI_AGENT_MODEL || 'gemini-3.5-flash',
    );
    return new FallbackModel(model, openaiFor(openai), 'Gemini');
  });

const NO_KEYS = 'Connect your Google Gemini and OpenAI API keys in Settings → Integrations to use the AI team.';

/**
 * Agents are shared by every user, so the model is picked per call from the keys of the work
 * running now (withUserAI). No keys → an error, never the server's keys.
 */
class UserModel implements Model {
  constructor(private readonly kind: 'specialist' | 'master') {}
  private pick(): Model {
    const { gemini, openai } = currentAiKeys();
    if (!openai) throw new AiKeysMissingError(NO_KEYS);
    if (this.kind === 'master' || !gemini) return openaiFor(openai);
    return geminiFor(gemini, openai);
  }
  getResponse(request: ModelRequest): Promise<ModelResponse> {
    return this.pick().getResponse(request);
  }
  getStreamedResponse(request: ModelRequest): AsyncIterable<StreamEvent> {
    return this.pick().getStreamedResponse(request);
  }
}

let specialist: Model | null = null;
let master: Model | null = null;

/** The model for specialist agents: Gemini with OpenAI fallback, on the user's keys. */
export function specialistModel(): Model {
  return (specialist ??= new UserModel('specialist'));
}

/** The model for the Master Agent (planning, reviews, summaries): OpenAI on the user's key. */
export function masterModel(): Model {
  return (master ??= new UserModel('master'));
}

/** Spread into an Agent config: `{ model }` when one is set. */
export const withModel = (model: Model | string | undefined) => (model ? { model } : {});
