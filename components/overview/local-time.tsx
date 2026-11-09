'use client';

import { useSyncExternalStore } from 'react';

// Formats timestamps in the viewer's own timezone/locale. The server renders
// nothing (it doesn't know the viewer's timezone); the browser fills it in.
const subscribe = () => () => {};

export function LocalTime({ ms, format }: { ms: number; format: 'time' | 'relative' | 'weekday' }) {
  const text = useSyncExternalStore(subscribe, () => formatTime(ms, format), () => '');
  return <time dateTime={new Date(ms).toISOString()}>{text}</time>;
}

function formatTime(ms: number, format: 'time' | 'relative' | 'weekday') {
  const d = new Date(ms);
  if (format === 'time') return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (format === 'weekday') return d.toLocaleDateString(undefined, { weekday: 'short' });
  const diff = ms - Date.now();
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  const abs = Math.abs(diff);
  if (abs < 60_000) return 'just now';
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), 'hour');
  return rtf.format(Math.round(diff / 86_400_000), 'day');
}

export function DateBadge({ ms, color, tint }: { ms: number; color: string; tint: string }) {
  const month = useSyncExternalStore(subscribe, () => new Date(ms).toLocaleDateString(undefined, { month: 'short' }), () => '');
  const day = useSyncExternalStore(subscribe, () => String(new Date(ms).getDate()), () => '');
  return (
    <span className="flex size-12 shrink-0 flex-col items-center justify-center rounded-2xl" style={{ background: tint, color }}>
      <span className="text-[10px] font-semibold uppercase leading-none tracking-wide">{month}</span>
      <span className="mt-0.5 text-lg font-bold leading-none">{day}</span>
    </span>
  );
}
