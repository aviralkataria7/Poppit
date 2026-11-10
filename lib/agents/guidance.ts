import 'server-only';
import { getTaskNotes } from '@/lib/orchestration/store';
import type { AgentTaskContext } from './context';

// Keeps a running agent on track. Every tool result passes through here, which adds:
//   - information the user added to the task while the agent was working ("📌 New information…"),
//     so it is applied right away instead of in a new task
//   - a change of browsing permission (the user said "don't browse")
//   - step- and time-budget reminders, so the agent wraps up on time (each agent has a few minutes)
//     instead of looping or getting stuck

/** Computer and browser actions per run before the agent must wrap up. */
export const STEP_BUDGET = 40;
const WARN_AT = 30;
const NOTES_CHECK_MS = 10_000;

/** Time left in the agent's budget (ms). */
export const timeLeft = (ctx: AgentTaskContext) => ctx.deadlineAt - Date.now();
/** Time to start wrapping up. */
const WRAP_UP_MS = 75_000;

export const TIME_UP =
  "Time's up for this task. Don't start anything new: call report_result now with what you have (say briefly what's unfinished).";

/** Counts a computer/browser action. Returns a message instead when the step or time budget is spent. */
export function takeStep(ctx: AgentTaskContext): string | null {
  if (timeLeft(ctx) <= 0) return TIME_UP;
  if (ctx.steps >= STEP_BUDGET) {
    return `Step budget used up (${STEP_BUDGET} actions). Don't use the computer or browser any more: call report_result now with what you found, and say what is still missing.`;
  }
  ctx.steps++;
  return null;
}

/** New notes from the user since the agent last saw them (checked every few seconds). */
export async function pendingUpdates(ctx: AgentTaskContext, force = false): Promise<string | null> {
  if (!force && Date.now() - ctx.notesCheckedAt < NOTES_CHECK_MS) return null;
  ctx.notesCheckedAt = Date.now();
  let latest;
  try {
    latest = await getTaskNotes(ctx.uid, ctx.taskId);
  } catch {
    return null;
  }
  const lines: string[] = [];
  const fresh = latest.notes.slice(ctx.notesSeen);
  if (fresh.length) {
    ctx.notesSeen = latest.notes.length;
    lines.push(`📌 New information from the user for this task (it overrides earlier assumptions; adjust your work):\n${fresh.map((n) => `- ${n.text}`).join('\n')}`);
  }
  if (latest.browsing !== ctx.browsing) {
    ctx.browsing = latest.browsing;
    lines.push(
      latest.browsing === 'off'
        ? '📌 The user asked you not to browse the web for this task. Stop using the browser and finish from your own knowledge.'
        : latest.browsing === 'required'
          ? '📌 The user wants this task based on live sources: check current information in the browser.'
          : '📌 Browse when you need current or uncertain information; otherwise use your own knowledge.',
    );
  }
  return lines.length ? lines.join('\n\n') : null;
}

/** A tool's text result with any updates and budget reminders appended. */
export async function withUpdates(ctx: AgentTaskContext, text: string): Promise<string> {
  const parts = [text];
  const updates = await pendingUpdates(ctx);
  if (updates) parts.push(updates);
  const left = timeLeft(ctx);
  if (left <= 0) parts.push(TIME_UP);
  else if (left < WRAP_UP_MS) parts.push(`(About ${Math.max(1, Math.round(left / 1000))} seconds left: finish this step, then call report_result.)`);
  else if (ctx.steps >= WARN_AT && ctx.steps < STEP_BUDGET) {
    parts.push(`(${STEP_BUDGET - ctx.steps} computer/browser actions left: start wrapping up and call report_result soon.)`);
  }
  return parts.join('\n\n');
}
