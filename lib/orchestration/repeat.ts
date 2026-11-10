import type { RepeatRule } from './types';

// Repeat rules for scheduled tasks. Pure functions (no server code), so they are easy to test.
//
// Occurrence k of a rule is `anchor + k × every × unit`. Hours are exact durations; days, weeks and
// months are calendar steps in the rule's time zone, so a task set for 9:00 stays at 9:00 local
// time across daylight saving changes, and the 31st becomes the last day of shorter months.
// Counting from the anchor (not from the previous run) means the schedule never drifts.

const HOUR_MS = 3_600_000;
/** Safety bound when skipping occurrences missed during downtime. */
const MAX_SKIPS = 100_000;

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

type Wall = { year: number; month: number; day: number; hour: number; minute: number; second: number; ms: number };

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The local date and time at `ms` in `timeZone`. */
function toWall(ms: number, timeZone: string): Wall {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    ms: ((ms % 1000) + 1000) % 1000,
  };
}

const wallAsUtc = (w: Wall) => Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second, w.ms);

/** The instant when the clock in `timeZone` shows `wall`. Times skipped by DST move forward. */
function fromWall(wall: Wall, timeZone: string): number {
  const guess = wallAsUtc(wall);
  const offsetAt = (ms: number) => wallAsUtc(toWall(ms, timeZone)) - ms;
  const first = guess - offsetAt(guess);
  const second = guess - offsetAt(first);
  return first === second ? first : Math.max(first, second);
}

/**
 * The instant when the clock in `timeZone` shows `date` (YYYY-MM-DD) at `time` (HH:mm). Times
 * skipped by daylight saving move forward. Returns null for invalid input.
 */
export function zonedTimeToUtc(date: string, time: string, timeZone: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t || !isValidTimeZone(timeZone)) return null;
  const wall = { year: +d[1], month: +d[2], day: +d[3], hour: +t[1], minute: +t[2], second: 0, ms: 0 };
  if (wall.month < 1 || wall.month > 12 || wall.day < 1 || wall.day > 31 || wall.hour > 23 || wall.minute > 59) return null;
  return fromWall(wall, timeZone);
}

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Occurrence `k` of the rule (k = 0 is the anchor). */
export function occurrence(rule: Pick<RepeatRule, 'every' | 'unit' | 'anchor' | 'timeZone'>, k: number): number {
  const steps = rule.every * k;
  if (rule.unit === 'hour') return rule.anchor + steps * HOUR_MS;

  const start = toWall(rule.anchor, rule.timeZone);
  if (rule.unit === 'day' || rule.unit === 'week') {
    const days = rule.unit === 'day' ? steps : steps * 7;
    // Calendar arithmetic on the local date, done in UTC so no DST applies to the date itself.
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + days));
    return fromWall({ ...start, year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }, rule.timeZone);
  }
  const monthIndex = start.month - 1 + steps;
  const year = start.year + Math.floor(monthIndex / 12);
  const month = (((monthIndex % 12) + 12) % 12) + 1;
  return fromWall({ ...start, year, month, day: Math.min(start.day, daysInMonth(year, month)) }, rule.timeZone);
}

/**
 * When a repeating task should run next, after a run that was scheduled for `lastScheduledAt`.
 * Occurrences already in the past (`now`) are skipped rather than run in a burst. Returns null when
 * the series is over (`count` runs done, or past `until`).
 *
 * @param runsDone completed runs, including the one that just finished
 */
export function nextRunAfter(rule: RepeatRule, lastScheduledAt: number, runsDone: number, now: number): number | null {
  if (rule.count !== null && runsDone >= rule.count) return null;
  const after = Math.max(lastScheduledAt, now);
  for (let k = 1; k <= MAX_SKIPS; k++) {
    const at = occurrence(rule, k);
    if (at > after) return rule.until !== null && at > rule.until ? null : at;
  }
  return null;
}

/** A short description such as "Every week" or "Every 2 days, 4 times". */
export function describeRepeat(rule: Pick<RepeatRule, 'every' | 'unit' | 'count' | 'until'>): string {
  const unit = rule.every === 1 ? rule.unit : `${rule.every} ${rule.unit}s`;
  const limit = rule.count ? `, ${rule.count} times` : rule.until ? `, until ${new Date(rule.until).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : '';
  return `Every ${unit}${limit}`;
}
