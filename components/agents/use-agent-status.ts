'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentStatus, CampaignAgentStatus, SpecialistId } from '@/lib/orchestration/types';

// The campaign's live agent status, from GET /api/campaigns/:id/agent-status (read from Firestore
// on every request). The office, the roster, the status popovers and the Computer tab all read
// this one source, so they always agree. Polls fast while an agent is working or waiting for the
// user, slower otherwise, and refreshes when the tab comes back into view.

const POLL_ACTIVE_MS = 3000;
const POLL_IDLE_MS = 60_000;

const ACTIVE: AgentStatus['status'][] = ['queued', 'running', 'waiting_for_user'];

export function useAgentStatus(campaignId: string | null) {
  const [data, setData] = useState<CampaignAgentStatus | null>(null);
  const [failed, setFailed] = useState(false);
  // Server clock minus local clock, so elapsed times don't depend on the device's clock.
  const [skew, setSkew] = useState(0);
  const inflight = useRef(false);

  const refresh = useCallback(async () => {
    if (!campaignId || inflight.current) return;
    inflight.current = true;
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/agent-status`, { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as CampaignAgentStatus | null;
      if (!res.ok || !json?.agents) throw new Error();
      setData(json);
      setSkew(json.now - Date.now());
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      inflight.current = false;
    }
  }, [campaignId]);

  useEffect(() => {
    refresh();
    const onFocus = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const busy = Boolean(data && (data.agents.some((a) => ACTIVE.includes(a.status)) || data.sandbox.lockedBy));
  useEffect(() => {
    if (!campaignId) return;
    const timer = setInterval(() => document.visibilityState === 'visible' && refresh(), busy ? POLL_ACTIVE_MS : POLL_IDLE_MS);
    return () => clearInterval(timer);
  }, [campaignId, busy, refresh]);

  const byAgent = useCallback((agentType: string): AgentStatus | null => data?.agents.find((a) => a.agentType === (agentType as SpecialistId)) ?? null, [data]);

  return { data, failed, refresh, byAgent, skew };
}

/** Whether an agent counts as "working" for badges and counts. */
export const isWorking = (s: AgentStatus | null) => !!s && (s.status === 'running' || s.status === 'queued');

/** A ticking clock (ms), adjusted by the server skew; ticks only while `active`. */
export function useNow(active: boolean, skew = 0) {
  const [now, setNow] = useState(() => Date.now() + skew);
  useEffect(() => {
    setNow(Date.now() + skew);
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now() + skew), 1000);
    return () => clearInterval(timer);
  }, [active, skew]);
  return now;
}

export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${Math.floor(h / 24)}d`;
}
