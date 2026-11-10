import 'server-only';
import type { Sandbox } from '@e2b/desktop';
import { ensureSandbox, touchSandbox } from '@/lib/sandbox/manager';
import { acquireSandboxLock, releaseSandboxLock, type LockHolder } from '@/lib/sandbox/lock';
import { setCurrentStep } from '@/lib/orchestration/store';
import type { AgentTaskContext } from './context';

// How tools reach the campaign's sandbox. Several agents can use it at once: the browser works
// per tab (no shared mouse or keyboard), and files are per path. Only actions that drive the
// desktop's single mouse and keyboard (computer_action) take the sandbox lock, briefly, one action
// at a time; while the user holds it ("Login now"), those actions wait.

export class SandboxUnavailableError extends Error {}

/** The running campaign sandbox, kept awake, with the agent's current step recorded for the UI. */
export async function useSandbox(ctx: AgentTaskContext, step: string): Promise<Sandbox> {
  if (!ctx.campaignId || !ctx.usesSandbox) throw new SandboxUnavailableError('This agent has no computer for this task.');
  const sandbox = await ensureSandbox(ctx.campaignId);
  await Promise.all([touchSandbox(ctx.campaignId, sandbox), reportStep(ctx, step, sandbox.sandboxId)]);
  return sandbox;
}

const DESKTOP_LOCK_MS = 90_000;
const DESKTOP_WAIT_MS = 20_000;

/**
 * Runs `fn` while holding the desktop (mouse and keyboard). Waits briefly if another agent is
 * mid-action; returns null if the desktop stays busy (e.g. the user is logging in).
 */
export async function withDesktop<T>(ctx: AgentTaskContext, fn: () => Promise<T>): Promise<T | null> {
  if (!ctx.campaignId) return null;
  const holder: LockHolder = { kind: 'agent', taskId: ctx.taskId, runId: ctx.runId, agentType: ctx.agentType };
  const deadline = Date.now() + DESKTOP_WAIT_MS;
  while (!(await acquireSandboxLock(ctx.campaignId, holder, DESKTOP_LOCK_MS))) {
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, 1500));
  }
  try {
    return await fn();
  } finally {
    await releaseSandboxLock(ctx.campaignId, holder).catch(() => {});
  }
}

/** Updates the task's current step (shown live in the UI). Never fails the tool. */
export async function reportStep(ctx: AgentTaskContext, step: string, sandboxId?: string): Promise<void> {
  await setCurrentStep(ctx.uid, ctx.taskId, ctx.runId, step.slice(0, 140), sandboxId).catch(() => {});
}
