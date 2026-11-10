import { BROWSING_MODES, REPEAT_UNITS, isSpecialistId, type BrowsingMode, type RepeatRule, type RepeatUnit, type SpecialistId } from './types';

// Validation for the task plans the Master Agent proposes. Pure functions, so they are easy to test
// and safe to run on untrusted model output.

export const MAX_TASKS_PER_PLAN = 8;
/** Tasks can be scheduled up to a year ahead. */
const MAX_SCHEDULE_AHEAD_MS = 365 * 24 * 3_600_000;
/** Repeating tasks run at most this many times; open-ended repeats get DEFAULT_REPEAT_COUNT. */
export const MAX_REPEAT_COUNT = 100;
export const DEFAULT_REPEAT_COUNT = 12;

export type RepeatDraft = { every: number; unit: string; until: number | null; count: number | null };

/** A task as the Master Agent drafts it: `key` is a short label other tasks use in `dependsOn`. */
export type TaskDraft = {
  key: string;
  agentType: string;
  title: string;
  instructions: string;
  dependsOn: string[];
  /** When to run (ms), or null for as soon as possible. */
  runAt: number | null;
  repeat: RepeatDraft | null;
  /** Null means "auto". */
  browsing?: string | null;
};

export type ValidTaskDraft = Omit<TaskDraft, 'agentType' | 'runAt' | 'repeat' | 'browsing'> & {
  agentType: SpecialistId;
  scheduledAt: number;
  repeat: RepeatRule | null;
  browsing: BrowsingMode;
};

export class PlanValidationError extends Error {}

/**
 * Checks a drafted plan and returns its tasks in an order where every task comes after the tasks
 * it depends on. Throws PlanValidationError with a message the model can act on.
 */
export function validatePlan(drafts: TaskDraft[], { now, timeZone }: { now: number; timeZone: string }): ValidTaskDraft[] {
  if (drafts.length === 0) throw new PlanValidationError('A plan needs at least one task.');
  if (drafts.length > MAX_TASKS_PER_PLAN) {
    throw new PlanValidationError(`A plan can have at most ${MAX_TASKS_PER_PLAN} tasks. Combine related work.`);
  }

  const byKey = new Map<string, TaskDraft>();
  for (const d of drafts) {
    const key = d.key.trim();
    if (!key) throw new PlanValidationError('Every task needs a key.');
    if (byKey.has(key)) throw new PlanValidationError(`Two tasks share the key "${key}". Keys must be unique.`);
    if (!isSpecialistId(d.agentType)) throw new PlanValidationError(`"${d.agentType}" is not an agent on the team.`);
    if (!d.title.trim() || !d.instructions.trim()) throw new PlanValidationError(`Task "${key}" needs a title and instructions.`);
    byKey.set(key, { ...d, key });
  }

  for (const d of byKey.values()) {
    for (const dep of d.dependsOn) {
      if (dep === d.key) throw new PlanValidationError(`Task "${d.key}" can't depend on itself.`);
      if (!byKey.has(dep)) throw new PlanValidationError(`Task "${d.key}" depends on "${dep}", which isn't in the plan.`);
    }
  }

  // Topological sort (Kahn's algorithm); anything left over is part of a cycle.
  const remaining = new Map([...byKey.values()].map((d) => [d.key, new Set(d.dependsOn)]));
  const ordered: ValidTaskDraft[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining.entries()].filter(([, deps]) => deps.size === 0).map(([key]) => key);
    if (ready.length === 0) {
      throw new PlanValidationError(`These tasks depend on each other in a loop: ${[...remaining.keys()].join(', ')}.`);
    }
    for (const key of ready) {
      remaining.delete(key);
      for (const deps of remaining.values()) deps.delete(key);
      const d = byKey.get(key)!;
      const scheduledAt = normalizeRunAt(d, now);
      ordered.push({
        key: d.key,
        title: d.title,
        instructions: d.instructions,
        agentType: d.agentType as SpecialistId,
        dependsOn: [...new Set(d.dependsOn)],
        scheduledAt,
        repeat: d.repeat ? normalizeRepeat(d, scheduledAt, timeZone) : null,
        browsing: (BROWSING_MODES as readonly string[]).includes(d.browsing ?? '') ? (d.browsing as BrowsingMode) : 'auto',
      });
    }
  }
  return ordered;
}

/** Past or missing times mean "now"; anything more than a year out is refused. */
function normalizeRunAt(d: TaskDraft, now: number): number {
  if (d.runAt === null || !Number.isFinite(d.runAt) || d.runAt < now) return now;
  if (d.runAt - now > MAX_SCHEDULE_AHEAD_MS) throw new PlanValidationError(`Task "${d.key}" is scheduled more than a year ahead.`);
  return d.runAt;
}

function normalizeRepeat(d: TaskDraft, anchor: number, timeZone: string): RepeatRule {
  const r = d.repeat!;
  if (!(REPEAT_UNITS as readonly string[]).includes(r.unit)) throw new PlanValidationError(`Task "${d.key}": repeat unit must be one of ${REPEAT_UNITS.join(', ')}.`);
  if (!Number.isInteger(r.every) || r.every < 1 || r.every > 365) throw new PlanValidationError(`Task "${d.key}": repeat "every" must be a whole number from 1 to 365.`);
  if (r.until !== null && (!Number.isFinite(r.until) || r.until <= anchor)) throw new PlanValidationError(`Task "${d.key}": the repeat end must be after the first run.`);
  if (r.count !== null && (!Number.isInteger(r.count) || r.count < 2 || r.count > MAX_REPEAT_COUNT)) {
    throw new PlanValidationError(`Task "${d.key}": repeat count must be between 2 and ${MAX_REPEAT_COUNT}.`);
  }
  // Open-ended series are capped, so a forgotten plan doesn't run forever.
  const count = r.count ?? (r.until === null ? DEFAULT_REPEAT_COUNT : null);
  return { every: r.every, unit: r.unit as RepeatUnit, until: r.until, count, timeZone, anchor };
}

/** Ids of every task that depends on `taskId`, directly or through other tasks. */
export function dependentsOf(taskId: string, tasks: { id: string; dependsOn: string[] }[]): Set<string> {
  const found = new Set<string>();
  const queue = [taskId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const t of tasks) {
      if (t.dependsOn.includes(current) && !found.has(t.id)) {
        found.add(t.id);
        queue.push(t.id);
      }
    }
  }
  return found;
}
