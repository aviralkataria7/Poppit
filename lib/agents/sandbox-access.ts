import 'server-only';
import type { Sandbox } from '@e2b/desktop';
import { ensureSandbox, touchSandbox } from '@/lib/sandbox/manager';
import { renewSandboxLock } from '@/lib/sandbox/lock';
import { setCurrentStep } from '@/lib/orchestration/store';
import type { AgentTaskContext } from './context';

// How tools reach the campaign's sandbox. Every use checks this run still holds the sandbox lock
// (so two agents never drive the same desktop), keeps the sandbox awake, and records the agent's
// current step for the live status in the UI.

export class SandboxUnavailableError extends Error {}

export async function useSandbox(ctx: AgentTaskContext, step: string): Promise<Sandbox> {
  if (!ctx.campaignId || !ctx.usesSandbox) throw new SandboxUnavailableError('This agent has no computer for this task.');
  const holder = { kind: 'agent' as const, taskId: ctx.taskId, runId: ctx.runId, agentType: ctx.agentType };
  if (!(await renewSandboxLock(ctx.campaignId, holder))) {
    throw new SandboxUnavailableError('The computer is in use by someone else right now. Finish without it or try again later.');
  }
  const sandbox = await ensureSandbox(ctx.campaignId);
  await Promise.all([touchSandbox(ctx.campaignId, sandbox), reportStep(ctx, step, sandbox.sandboxId)]);
  return sandbox;
}

/** Updates the task's current step (shown live in the UI). Never fails the tool. */
export async function reportStep(ctx: AgentTaskContext, step: string, sandboxId?: string): Promise<void> {
  await setCurrentStep(ctx.uid, ctx.taskId, ctx.runId, step.slice(0, 140), sandboxId).catch(() => {});
}
