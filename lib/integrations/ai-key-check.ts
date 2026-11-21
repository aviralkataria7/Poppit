import 'server-only';
import { GoogleGenAI } from '@google/genai';
import { getDefaultModel } from '@openai/agents';
import { AGENT_MODEL, openaiClientFor } from '@/lib/ai/openai-client';
import { explainImageFailure, probeImage } from '@/lib/ai/images';
import { recordCapability, resolveAiKeys, type AiCapability, type AiProvider } from './ai-keys';

// Settings → Integrations → "Check": tests what a user's key can do and records it on the key.
//   text    a tiny request (costs next to nothing)
//   images  asks for one small image: free when the plan has no image access (it's refused), about
//           ₹1–3 when it's allowed. Only run when the user asks.

function explainTextFailure(provider: AiProvider, error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/API key not valid|invalid_api_key|Incorrect API key|401/i.test(text)) return 'The key isn’t valid any more. Connect it again.';
  if (provider === 'openai' && /insufficient_quota|billing|exceeded your current quota/i.test(text)) return 'No credit: add credit under Billing on platform.openai.com.';
  if (/quota|RESOURCE_EXHAUSTED|429/i.test(text)) return 'The key’s limit for now is used up. Try again later.';
  return `It didn’t answer (${text.slice(0, 140)}).`;
}

async function probeText(provider: AiProvider, key: string) {
  if (provider === 'gemini') {
    await new GoogleGenAI({ apiKey: key }).models.generateContent({ model: process.env.GEMINI_AGENT_MODEL || 'gemini-3.5-flash', contents: 'Reply with OK.', config: { maxOutputTokens: 8 } });
    return;
  }
  await openaiClientFor(key).responses.create({ model: AGENT_MODEL || getDefaultModel(), input: 'Reply with OK.', max_output_tokens: 16 });
}

/** Tests the user's key (their own, or the server's for the app owner) and records the results. */
export async function checkAiKey(uid: string, provider: AiProvider, what: AiCapability[]): Promise<void> {
  const key = (await resolveAiKeys(uid))[provider];
  if (!key) throw new Error('Connect a key first.');
  if (what.includes('text')) {
    try {
      await probeText(provider, key);
      await recordCapability(uid, provider, 'text', true);
    } catch (error) {
      await recordCapability(uid, provider, 'text', false, explainTextFailure(provider, error));
    }
  }
  if (what.includes('images')) {
    try {
      await probeImage(provider, key);
      await recordCapability(uid, provider, 'images', true);
    } catch (error) {
      await recordCapability(uid, provider, 'images', false, explainImageFailure(provider, error).text);
    }
  }
}
