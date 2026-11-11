import 'server-only';
import { getComputer, touchComputer, type CampaignComputer } from '@/lib/sandbox/computer';
import { setCurrentStep } from '@/lib/orchestration/store';
import type { AgentTaskContext } from './context';

// How tools reach the campaign's computer (local Chrome by default, or an E2B sandbox; see
// lib/sandbox/computer.ts). Several agents can use it at once: the browser works per tab, so no
// lock is needed. While the user holds the computer ("Login now"), agents work in background tabs.

export class SandboxUnavailableError extends Error {}

/** The campaign's running computer, kept awake, with the agent's current step recorded for the UI. */
export async function useSandbox(ctx: AgentTaskContext, step: string): Promise<CampaignComputer> {
  if (!ctx.campaignId || !ctx.usesSandbox) throw new SandboxUnavailableError('This agent has no computer for this task.');
  const computer = await getComputer(ctx.campaignId);
  await Promise.all([touchComputer(computer), reportStep(ctx, step, computer.id)]);
  return computer;
}

/** Updates the task's current step (shown live in the UI). Never fails the tool. */
export async function reportStep(ctx: AgentTaskContext, step: string, sandboxId?: string): Promise<void> {
  await setCurrentStep(ctx.uid, ctx.taskId, ctx.runId, step.slice(0, 140), sandboxId).catch(() => {});
}
