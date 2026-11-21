'use client';

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, HelpCircle, KeyRound, Loader2, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import type { AiCapability, AiKeyStatus, AiProvider, CapabilityState } from '@/lib/integrations/ai-keys';

// Settings → Integrations: the user's own AI keys. The AI team needs both: the Master Agent plans
// on OpenAI, the specialists write on Gemini (falling back to OpenAI), images use Gemini then
// OpenAI. Usage is billed by Google and OpenAI to the user's own accounts.

const PROVIDERS: Record<AiProvider, { name: string; url: string; linkLabel: string; steps: string[]; note: string; tint: string; color: string }> = {
  gemini: {
    name: 'Google Gemini',
    url: 'https://aistudio.google.com/app/apikey',
    linkLabel: 'Google AI Studio',
    steps: ['Click “Create API key”, then copy it.'],
    note: 'The AI team’s research and writing, and images. Writing is free on Google’s free tier; images are billed by Google (about ₹3–6 each).',
    tint: '#EAF1FE',
    color: '#2F6FDB',
  },
  openai: {
    name: 'OpenAI',
    url: 'https://platform.openai.com/api-keys',
    linkLabel: 'OpenAI API keys',
    steps: ['Click “Create new secret key”, then copy it.', 'Add a little credit under Billing if your account has none.'],
    note: 'The Master Agent’s planning and reviews, and a backup when Gemini is busy. Billed by OpenAI to your account.',
    tint: '#EEEEF2',
    color: '#20212A',
  },
};

function KeyRow({ provider, initial }: { provider: AiProvider; initial: AiKeyStatus }) {
  const p = PROVIDERS[provider];
  const [conn, setConn] = useState(initial);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<'connect' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const call = async (method: 'POST' | 'DELETE', body?: object) => {
    setBusy(method === 'POST' ? 'connect' : 'remove');
    setError(null);
    setSaved(false);
    const res = await fetch(`/api/integrations/${provider}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(null);
    if (!res?.ok) return setError(typeof data?.error === 'string' ? data.error : 'Something went wrong. Please try again.');
    setConn({ ...data, serverKey: initial.serverKey, capabilities: {} });
    setKey('');
    if (method === 'POST') {
      setSaved(true);
      void check(['text']); // a new key: see right away whether it can write
    }
  };

  const [checking, setChecking] = useState<AiCapability[] | null>(null);
  /** Tests what the key can do (writing; images only when asked) and shows the results. */
  const check = async (what: AiCapability[]) => {
    setChecking(what);
    setError(null);
    const res = await fetch(`/api/integrations/${provider}/check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ what }) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setChecking(null);
    if (!res?.ok) return setError(typeof data?.error === 'string' ? data.error : 'The check failed. Please try again.');
    setConn(data);
  };
  const usable = conn.connected || conn.serverKey;

  return (
    <li className="grid gap-3 rounded-2xl bg-[#FAF9FD] p-4 ring-1 ring-[#20212A]/[0.05]">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl" style={{ background: p.tint, color: p.color }}>
          <KeyRound className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-[#20212A]">
            {p.name}
            {conn.connected ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#E2F7EE] px-2 py-0.5 text-[11px] font-semibold text-[#1FA97A]">
                <CheckCircle2 className="size-3" /> Key ····{conn.keyLast4}
              </span>
            ) : conn.serverKey ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#E2F7EE] px-2 py-0.5 text-[11px] font-semibold text-[#1FA97A]">
                <CheckCircle2 className="size-3" /> Connected · Poppit’s server key
              </span>
            ) : (
              <span className="rounded-full bg-[#FFF4D9] px-2 py-0.5 text-[11px] font-semibold text-[#B87A00]">Required</span>
            )}
          </p>
          <p className="text-xs text-[#20212A]/50">
            {!conn.connected && conn.serverKey ? 'Your account (the app owner) uses the key from the server’s settings. You can paste your own key instead.' : p.note}
          </p>
        </div>
        {conn.connected && (
          <button
            type="button"
            onClick={() => setConfirmRemove(true)}
            disabled={busy !== null}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#20212A]/10 bg-white px-4 text-sm font-medium text-[#20212A] transition hover:bg-[#F7F6FA] disabled:opacity-50"
          >
            {busy === 'remove' && <Loader2 className="size-4 animate-spin" />} Disconnect
          </button>
        )}
      </div>

      {usable && (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Capability label="Writing" state={conn.capabilities.text} />
            <Capability label="Images" state={conn.capabilities.images} />
            <button
              type="button"
              onClick={() => check(['text', 'images'])}
              disabled={checking !== null}
              title="Tests writing and images. The image test is free if your plan has no image access; otherwise it makes one small test image (about ₹1–3)."
              className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold text-[#2F6FDB] transition hover:bg-[#EAF1FE] disabled:opacity-50"
            >
              {checking ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} {checking ? 'Checking…' : 'Check what this key can do'}
            </button>
          </div>
          {(['text', 'images'] as const)
            .map((k) => conn.capabilities[k])
            .filter((c): c is CapabilityState => !!c && !c.ok && !!c.reason)
            .map((c, i) => (
              <p key={i} className="flex items-start gap-1.5 rounded-xl bg-[#FFF8E6] px-3 py-2 text-xs text-[#8A5A00]">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {c.reason}
              </p>
            ))}
        </div>
      )}

      {!conn.connected && !conn.serverKey && (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (key.trim()) call('POST', { apiKey: key });
          }}
        >
          <ol className="grid gap-0.5 text-sm text-[#20212A]/65">
            <li>
              1. Open{' '}
              <a href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-[#2F6FDB] hover:underline">
                {p.linkLabel} <ExternalLink className="size-3.5" />
              </a>{' '}
              and sign in.
            </li>
            {p.steps.map((s, i) => (
              <li key={s}>
                {i + 2}. {s}
              </li>
            ))}
            <li>{p.steps.length + 2}. Paste it here. It’s stored encrypted and only used for your work.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <label htmlFor={`${provider}-key`} className="sr-only">
              {p.name} API key
            </label>
            <input
              id={`${provider}-key`}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={`Paste your ${p.name} API key`}
              className="h-10 min-w-0 flex-1 rounded-xl bg-white px-3 text-sm text-[#20212A] outline-none ring-1 ring-[#20212A]/[0.08] focus:ring-2 focus:ring-[#2F6FDB]/40"
            />
            <button type="submit" disabled={busy !== null || !key.trim()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#20212A] px-4 text-sm font-semibold text-white transition hover:bg-[#33343f] disabled:opacity-40">
              {busy === 'connect' && <Loader2 className="size-4 animate-spin" />} Connect
            </button>
          </div>
        </form>
      )}

      {(error || saved) && (
        <p role="status" className={cn('rounded-xl px-3 py-2 text-sm', error ? 'bg-[#FFF4F4] text-[#B42318]' : 'bg-[#E2F7EE] text-[#147A58]')}>
          {error ?? `${p.name} is connected.`}
        </p>
      )}

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Disconnect ${p.name}?`}
        description="Your key is removed from Poppit. The AI team stops working until you connect a key again."
        confirmLabel="Disconnect"
        onConfirm={() => call('DELETE')}
      />
    </li>
  );
}

export function AiKeysCard({ connections }: { connections: Record<AiProvider, AiKeyStatus> }) {
  const ok = (c: AiKeyStatus) => c.connected || c.serverKey;
  const ready = ok(connections.gemini) && ok(connections.openai);
  return (
    <section className="rounded-[28px] bg-white p-5 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04] sm:p-6" aria-labelledby="ai-keys-title">
      <div className="flex items-start gap-3">
        <span className="flex size-11 items-center justify-center rounded-2xl bg-[#EFEAFF] text-[#7C5CFF]">
          <KeyRound className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="ai-keys-title" className="font-semibold text-[#20212A]">
            Your AI keys
          </h2>
          <p className="mt-0.5 text-sm text-[#20212A]/55">
            The AI team runs on your own Google Gemini and OpenAI accounts. Connect both to use it; usage is billed by Google and OpenAI to you.
          </p>
        </div>
      </div>
      {!ready && (
        <p role="status" className="mt-4 rounded-xl bg-[#FFF8E6] px-3 py-2 text-sm text-[#8A5A00]">
          The AI team, chats and image creation stay off until both keys are connected{ok(connections.gemini) ? ' (OpenAI is still missing)' : ok(connections.openai) ? ' (Google Gemini is still missing)' : ''}.
        </p>
      )}
      <ul className="mt-5 grid gap-3">
        <KeyRow provider="gemini" initial={connections.gemini} />
        <KeyRow provider="openai" initial={connections.openai} />
      </ul>
    </section>
  );
}

/** "Writing ✓" / "Images ✗ Not in your plan" / "Images · not checked yet". */
function Capability({ label, state }: { label: string; state?: CapabilityState }) {
  if (!state) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#F4F2F9] px-2 py-0.5 text-[11px] font-semibold text-[#20212A]/50" title="Not checked yet. It's checked automatically the first time it's used, or with “Check”.">
        <HelpCircle className="size-3" /> {label} · not checked yet
      </span>
    );
  }
  return state.ok ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#E2F7EE] px-2 py-0.5 text-[11px] font-semibold text-[#1FA97A]">
      <CheckCircle2 className="size-3" /> {label} works
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF4D9] px-2 py-0.5 text-[11px] font-semibold text-[#B87A00]" title={state.reason ?? undefined}>
      <AlertTriangle className="size-3" /> {label} · {/plan|credit|verif/i.test(state.reason ?? '') ? 'not in your plan' : 'not working'}
    </span>
  );
}
