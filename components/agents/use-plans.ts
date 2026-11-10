'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlanWithTasks } from '@/lib/orchestration/types';

// The user's recent Master Agent plans with their tasks. Loaded once, then polled while a plan is
// active: often while an agent is working, slowly while tasks wait for their scheduled time.
// Callers also refresh it after anything that may change a plan (a Master Agent reply, a button on
// the task board).

const POLL_WORKING_MS = 4000;
const POLL_SCHEDULED_MS = 60_000;

export function usePlans() {
  const [plans, setPlans] = useState<PlanWithTasks[] | null>(null);
  const [failed, setFailed] = useState(false);
  const inflight = useRef(false);

  const refresh = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    try {
      const res = await fetch('/api/agents/plans', { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.plans)) throw new Error();
      setPlans(data.plans);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      inflight.current = false;
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const active = plans?.filter((p) => p.status === 'running') ?? [];
  const working = active.some((p) => p.tasks.some((t) => t.status === 'queued' || t.status === 'running'));
  const pollMs = working ? POLL_WORKING_MS : active.length ? POLL_SCHEDULED_MS : null;
  useEffect(() => {
    if (!pollMs) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, pollMs);
    return () => clearInterval(timer);
  }, [pollMs, refresh]);

  return { plans, failed, refresh };
}

/** The plan to feature: the newest one still in progress, if any. */
export function focusPlan(plans: PlanWithTasks[] | null): PlanWithTasks | null {
  return plans?.find((p) => p.status === 'running' || p.status === 'needs_input' || p.status === 'awaiting_approval') ?? null;
}

export type PlanActionType = 'approve' | 'cancel' | 'delete';

export async function planAction(planId: string, action: PlanActionType): Promise<string | null> {
  try {
    const url = `/api/agents/plans/${encodeURIComponent(planId)}`;
    const res =
      action === 'delete'
        ? await fetch(url, { method: 'DELETE' })
        : await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
    if (res.ok) return null;
    const data = await res.json().catch(() => null);
    return typeof data?.error === 'string' ? data.error : 'Something went wrong.';
  } catch {
    return 'Something went wrong. Check your connection.';
  }
}
