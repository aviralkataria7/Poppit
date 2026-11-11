// Calendar date math in the viewer's time zone. Days are plain calendar dates ("2026-11-12"),
// computed in UTC so daylight saving never shifts a day; a post's moment (ms) is placed on a day
// and hour with Intl in the viewer's zone.

export type Parts = { date: string; hour: number; minute: number };

const formatters = new Map<string, Intl.DateTimeFormat>();
function fmt(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Where a moment falls in a time zone: its calendar date, hour and minute. */
export function partsIn(ms: number, timeZone: string): Parts {
  const p = Object.fromEntries(fmt(timeZone).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute) };
}

const toDate = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const toKey = (d: Date) => d.toISOString().slice(0, 10);

export const addDays = (key: string, days: number) => {
  const d = toDate(key);
  d.setUTCDate(d.getUTCDate() + days);
  return toKey(d);
};

export const addMonths = (key: string, months: number) => {
  const d = toDate(key);
  return toKey(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1)));
};

/** Monday-based weekday, 0 = Monday … 6 = Sunday. */
export const weekday = (key: string) => (toDate(key).getUTCDay() + 6) % 7;
export const startOfWeek = (key: string) => addDays(key, -weekday(key));
export const startOfMonth = (key: string) => `${key.slice(0, 7)}-01`;
export const sameMonth = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7);

/** The 6 × 7 days shown for a month (Monday first). */
export function monthGrid(key: string): string[] {
  const first = startOfWeek(startOfMonth(key));
  return Array.from({ length: 42 }, (_, i) => addDays(first, i));
}

export const weekDays = (key: string) => Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(key), i));

export const pad = (n: number) => String(n).padStart(2, '0');

export function label(key: string, opts: Intl.DateTimeFormatOptions) {
  return toDate(key).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });
}

export function timeLabel(hour: number, minute: number) {
  return new Date(Date.UTC(2000, 0, 1, hour, minute)).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
}

/** "9 – 15 Nov 2026" (or "30 Nov – 6 Dec 2026"), in the viewer's locale order for each date. */
export function rangeLabel(first: string, last: string) {
  const end = label(last, { day: 'numeric', month: 'short', year: 'numeric' });
  if (first.slice(0, 7) === last.slice(0, 7)) return `${label(first, { day: 'numeric' })} – ${end}`;
  return `${label(first, { day: 'numeric', month: 'short' })} – ${end}`;
}

// Browsers can report a zone under an old name; show and save the current one.
const ZONE_ALIASES: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Europe/Kiev': 'Europe/Kyiv',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Pacific/Truk': 'Pacific/Chuuk',
};
export const canonicalZone = (zone: string) => ZONE_ALIASES[zone] ?? zone;
export const sameZone = (a: string, b: string) => canonicalZone(a) === canonicalZone(b);

export const hourLabel = (hour: number) => new Date(Date.UTC(2000, 0, 1, hour)).toLocaleTimeString(undefined, { hour: 'numeric', timeZone: 'UTC' });
