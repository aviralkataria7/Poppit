import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { getAdminDb } from '@/lib/firebase-admin';
import { decryptSecret, encryptSecret } from './secrets';

// Every user brings their own AI keys, connected in Settings → Integrations:
//   users/{uid}/integrations/gemini   { keyCiphertext, keyLast4, connectedAt }
//   users/{uid}/integrations/openai   { keyCiphertext, keyLast4, connectedAt }
// Keys are encrypted and only decrypted on the server. The AI team needs both: the Master Agent runs
// on OpenAI; the specialists on Gemini (falling back to OpenAI); images on Gemini (then OpenAI).
//
// The server's own GEMINI_API_KEY / OPENAI_API_KEY are used ONLY for the accounts listed in
// APP_KEY_OWNER_EMAILS (the app owner), and only for a key that account hasn't connected itself.
// Nobody else ever runs on them.
//
// Agents are shared by every user, so "whose keys" travels with the work: withUserAI() runs a piece
// of work with the user's keys, and the models read them per call (currentAiKeys). Code that calls a
// model outside withUserAI gets no key and fails, so the server's keys can't be used by accident.

export const AI_PROVIDERS = ['gemini', 'openai'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export const isAiProvider = (v: string): v is AiProvider => (AI_PROVIDERS as readonly string[]).includes(v);

const NAMES: Record<AiProvider, string> = { gemini: 'Google Gemini', openai: 'OpenAI' };
const ref = (uid: string, p: AiProvider) => getAdminDb().collection('users').doc(uid).collection('integrations').doc(p);

export type AiKeyConnection = { connected: boolean; keyLast4: string | null; connectedAt: number | null };
/** What a key can do, as last seen (from a check or from real use). */
export type AiCapability = 'text' | 'images';
export type CapabilityState = { ok: boolean; reason: string | null; at: number };
export type AiCapabilities = Partial<Record<AiCapability, CapabilityState>>;

/** For the Integrations card: the user's own key, whether the server's key covers them (app owner only), and what it can do. */
export type AiKeyStatus = AiKeyConnection & { serverKey: boolean; capabilities: AiCapabilities };
export type AiKeys = { gemini: string | null; openai: string | null };

/** Thrown when the user hasn't connected the keys the AI team needs. The message is shown as is. */
export class AiKeysMissingError extends Error {}

export async function getAiKeyConnection(uid: string, p: AiProvider): Promise<AiKeyConnection> {
  const doc = await ref(uid, p).get();
  if (!doc.exists || !doc.get('keyCiphertext')) return { connected: false, keyLast4: null, connectedAt: null };
  const at = doc.get('connectedAt');
  return { connected: true, keyLast4: doc.get('keyLast4') ?? null, connectedAt: at instanceof Timestamp ? at.toMillis() : null };
}

// ---- The app owner ------------------------------------------------------------------------------

const ownerEmails = () =>
  (process.env.APP_KEY_OWNER_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

const ownerCache = new Map<string, { owner: boolean; at: number }>();

/** Whether this account may use the server's own AI keys (APP_KEY_OWNER_EMAILS). */
export async function isAppKeyOwner(uid: string): Promise<boolean> {
  const emails = ownerEmails();
  if (!emails.length) return false;
  const hit = ownerCache.get(uid);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.owner;
  let owner = false;
  try {
    const u = await getAuth().getUser(uid);
    owner = !!u.email && u.emailVerified !== false && emails.includes(u.email.toLowerCase());
  } catch (error) {
    console.error('Checking the app owner failed:', error);
  }
  ownerCache.set(uid, { owner, at: Date.now() });
  return owner;
}

// ---- Keys ---------------------------------------------------------------------------------------

const keyCache = new Map<string, { key: string | null; at: number }>();
const CACHE_MS = 60_000;

async function ownKey(uid: string, p: AiProvider): Promise<string | null> {
  const id = `${uid}:${p}`;
  const hit = keyCache.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.key;
  const doc = await ref(uid, p).get();
  const stored = doc.get('keyCiphertext') as string | undefined;
  let key: string | null = null;
  try {
    key = stored ? decryptSecret(stored, uid) : null;
  } catch (error) {
    console.error(`Reading the user's ${p} key failed:`, error);
  }
  keyCache.set(id, { key, at: Date.now() });
  return key;
}

const serverKey = (p: AiProvider) => (p === 'gemini' ? process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY : process.env.OPENAI_API_KEY) || null;

/** The user's own key status plus whether the server's key is available to them (owner only). */
export async function getAiKeyStatus(uid: string, p: AiProvider): Promise<AiKeyStatus> {
  const [own, owner, caps] = await Promise.all([getAiKeyConnection(uid, p), isAppKeyOwner(uid), getCapabilities(uid, p)]);
  return { ...own, serverKey: owner && !!serverKey(p), capabilities: caps };
}

// ---- What each key can do -------------------------------------------------------------------------
// Stored on the key's doc (users/{uid}/integrations/{provider}.capabilities); connecting a new key
// replaces the doc, so old results never carry over to a different key.

async function getCapabilities(uid: string, p: AiProvider): Promise<AiCapabilities> {
  const caps = (await ref(uid, p).get()).get('capabilities') as Record<string, { ok?: boolean; reason?: string | null; at?: Timestamp }> | undefined;
  const out: AiCapabilities = {};
  for (const k of ['text', 'images'] as const) {
    const c = caps?.[k];
    if (c && typeof c.ok === 'boolean') out[k] = { ok: c.ok, reason: c.reason ?? null, at: c.at instanceof Timestamp ? c.at.toMillis() : 0 };
  }
  return out;
}

/** Records what a key can (or can't) do. Never throws. */
export async function recordCapability(uid: string | null | undefined, p: AiProvider, cap: AiCapability, ok: boolean, reason: string | null = null) {
  if (!uid) return;
  await ref(uid, p)
    .set({ capabilities: { [cap]: { ok, reason, at: Timestamp.now() } } }, { merge: true })
    .catch((e) => console.warn(`Recording ${p} ${cap} capability failed:`, e));
}

/** The user's keys: their own, plus the server's only for the app owner. Server only. */
export async function resolveAiKeys(uid: string | null | undefined): Promise<AiKeys> {
  if (!uid) return { gemini: null, openai: null };
  const [gemini, openai, owner] = await Promise.all([ownKey(uid, 'gemini').catch(() => null), ownKey(uid, 'openai').catch(() => null), isAppKeyOwner(uid)]);
  return { gemini: gemini || (owner ? serverKey('gemini') : null), openai: openai || (owner ? serverKey('openai') : null) };
}

/** Which keys are missing for the AI team (both are needed). */
export const missingProviders = (keys: AiKeys): AiProvider[] => AI_PROVIDERS.filter((p) => !keys[p]);

export function missingMessage(missing: AiProvider[]): string {
  const names = missing.map((p) => NAMES[p]).join(' and ');
  return `Connect your ${names} API key${missing.length > 1 ? 's' : ''} in Settings → Integrations to use the AI team.`;
}

/** Checks a key with the provider, then saves it encrypted. */
export async function connectAiKey(uid: string, p: AiProvider, apiKey: string): Promise<AiKeyConnection> {
  // Strip spaces and line breaks a copy can pick up (keys never contain them). The format varies
  // (Google keys may start with "AIza" or "AQ." and contain dots), so the provider is the real check.
  const key = apiKey.replace(/\s+/g, '');
  if (key.length < 20 || key.length > 400 || !/^[\x21-\x7E]+$/.test(key)) throw new Error(`That doesn’t look like ${p === 'gemini' ? 'a Gemini' : 'an OpenAI'} API key. Copy it again.`);
  const res =
    p === 'gemini'
      ? await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(15_000) }).catch(() => null)
      : await fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res) throw new Error(`${NAMES[p]} couldn’t be reached. Try again in a moment.`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error([400, 401, 403].includes(res.status) ? `${NAMES[p]} didn’t accept that key. Check it and try again.` : `${NAMES[p]} returned an error: ${body?.error?.message ?? res.status}`);
  }
  const now = Timestamp.now();
  await ref(uid, p).set({ keyCiphertext: encryptSecret(key, uid), keyLast4: key.slice(-4), connectedAt: now, updatedAt: now });
  keyCache.delete(`${uid}:${p}`);
  return getAiKeyConnection(uid, p);
}

export async function disconnectAiKey(uid: string, p: AiProvider): Promise<void> {
  await ref(uid, p).delete();
  keyCache.delete(`${uid}:${p}`);
}

// ---- Whose keys the current work uses ----------------------------------------------------------

const current = new AsyncLocalStorage<AiKeys>();

/**
 * Runs `fn` with the user's AI keys for every model call inside it. Throws AiKeysMissingError
 * (before doing anything) when the user hasn't connected both keys.
 */
export async function withUserAI<T>(uid: string | null | undefined, fn: () => Promise<T>): Promise<T> {
  const keys = await resolveAiKeys(uid);
  const missing = missingProviders(keys);
  if (missing.length) throw new AiKeysMissingError(missingMessage(missing));
  return current.run(keys, fn);
}

/** The keys for the work running now; none outside withUserAI. */
export const currentAiKeys = (): AiKeys => current.getStore() ?? { gemini: null, openai: null };
