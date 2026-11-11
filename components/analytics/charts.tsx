'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import type { DayPoint } from '@/lib/analytics/summary';

// Small SVG charts for the Analytics page (no chart library). Marks follow one spec: thin bars
// with 4px rounded tops anchored to the baseline, 2px lines, 2px surface gaps between fills,
// recessive grid; every mark has a hover/focus tooltip, and missing data is a gap, never a zero.

export const SERIES = { primary: '#2a78d6', failed: '#d03b3b' } as const;
/** Platform colors (validated categorical slots 1–3, fixed per platform); anything else folds into "Other". */
export const PLATFORM_COLORS: Record<string, string> = { instagram: '#2a78d6', youtube: '#1baf7a' };
export const OTHER_COLOR = '#8a8996';
const GRID = 'rgba(32,33,42,0.07)';
const AXIS_TEXT = 'rgba(32,33,42,0.45)';
const SURFACE = '#ffffff';

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
export const fmtCompact = (n: number) => compact.format(n);
export const fmtFull = (n: number) => n.toLocaleString();
export const dayLabel = (key: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });
};

/** A round ceiling (1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10 × 10ⁿ), so axes end on round numbers without wasting space. */
function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => f <= s) ?? 10;
  return step * p;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Rect with only the top corners rounded (data end), anchored to the baseline. */
function topRounded(x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h));
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export function Tooltip({ x, y, children, width }: { x: number; y: number; children: ReactNode; width: number }) {
  const left = Math.min(Math.max(x, 70), Math.max(70, width - 70));
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-10 min-w-[120px] -translate-x-1/2 -translate-y-full rounded-xl bg-[#20212A] px-3 py-2 text-xs text-white shadow-lg"
      style={{ left, top: Math.max(y - 8, 0) }}
    >
      {children}
    </div>
  );
}

export function TipRow({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <span className="flex items-center gap-2 whitespace-nowrap">
      <span className="h-0.5 w-3 rounded-full" style={{ background: color }} />
      <strong className="font-semibold">{value}</strong>
      <span className="text-white/60">{label}</span>
    </span>
  );
}

const H = 220;
const PAD = { top: 12, right: 8, bottom: 26, left: 40 };

function Axes({ width, max, ticks, labels }: { width: number; max: number; ticks: number[]; labels: { x: number; text: string }[] }) {
  const plotH = H - PAD.top - PAD.bottom;
  return (
    <g aria-hidden>
      {ticks.map((t) => {
        const y = PAD.top + plotH - (t / max) * plotH;
        return (
          <g key={t}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y} y2={y} stroke={GRID} />
            <text x={PAD.left - 8} y={y + 3.5} textAnchor="end" fontSize={10} fill={AXIS_TEXT}>
              {fmtCompact(t)}
            </text>
          </g>
        );
      })}
      {labels.map((l) => (
        <text key={l.x} x={l.x} y={H - 8} textAnchor="middle" fontSize={10} fill={AXIS_TEXT}>
          {l.text}
        </text>
      ))}
    </g>
  );
}

const xLabelsEvery = (n: number, plotW: number) => Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 64))));

/** Daily posting activity: published, with failed stacked on top (status red, labeled). */
export function ActivityChart({ days }: { days: DayPoint[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = H - PAD.top - PAD.bottom;
  const max = niceMax(Math.max(...days.map((d) => d.published + d.failed), 1));
  const band = days.length ? plotW / days.length : 0;
  const barW = Math.max(2, Math.min(24, band * 0.62));
  const every = xLabelsEvery(days.length, plotW);
  const y = (v: number) => (v / max) * plotH;

  return (
    <div ref={ref} className="relative" onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label="Posts published and failed per day">
          <Axes width={width} max={max} ticks={[0, max / 2, max].filter((t) => Number.isInteger(t))} labels={days.map((d, i) => (i % every === 0 ? { x: PAD.left + band * i + band / 2, text: dayLabel(d.date) } : null)).filter((l): l is { x: number; text: string } => !!l)} />
          {days.map((d, i) => {
            const x = PAD.left + band * i + (band - barW) / 2;
            const base = PAD.top + plotH;
            const ph = y(d.published);
            const fh = y(d.failed);
            const dim = hover !== null && hover !== i;
            return (
              <g key={d.date} opacity={dim ? 0.45 : 1}>
                {ph > 0 && <path d={topRounded(x, base - ph, barW, ph, d.failed ? 0 : 4)} fill={SERIES.primary} />}
                {fh > 0 && <path d={topRounded(x, base - ph - fh - (ph > 0 ? 2 : 0), barW, fh, 4)} fill={SERIES.failed} />}
                <rect
                  x={PAD.left + band * i}
                  y={PAD.top}
                  width={band}
                  height={plotH}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${dayLabel(d.date, { weekday: 'short', month: 'short', day: 'numeric' })}: ${d.published} published, ${d.failed} failed`}
                  onPointerEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  className="outline-none"
                />
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && days[hover] && (
        <Tooltip x={PAD.left + band * hover + band / 2} y={PAD.top + plotH - y(days[hover].published + days[hover].failed)} width={width}>
          <p className="mb-1 text-white/60">{dayLabel(days[hover].date, { weekday: 'short', month: 'short', day: 'numeric' })}</p>
          <TipRow color={SERIES.primary} label="published" value={String(days[hover].published)} />
          {days[hover].failed > 0 && <TipRow color={SERIES.failed} label="failed" value={String(days[hover].failed)} />}
        </Tooltip>
      )}
    </div>
  );
}

/**
 * A metric's running total over the range: the latest reported numbers of the posts published up
 * to each day (posts go out on scattered days, so a per-day line would be mostly gaps). The line
 * starts at the first day with reported data. Crosshair + tooltip with the day's own addition.
 */
export function TrendChart({ days, metric, label }: { days: DayPoint[]; metric: 'views' | 'engagement'; label: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = H - PAD.top - PAD.bottom;
  const added = days.map((d) => d[metric]);
  let running: number | null = null;
  const values = added.map((v) => {
    if (v !== null) running = (running ?? 0) + v;
    return running;
  });
  const max = niceMax(Math.max(...values.map((v) => v ?? 0), 1));
  const step = days.length > 1 ? plotW / (days.length - 1) : 0;
  const px = (i: number) => PAD.left + (days.length > 1 ? step * i : plotW / 2);
  const py = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const every = xLabelsEvery(days.length, plotW);

  // Line segments between reported days (a missing day breaks the line).
  const segments: { i: number; v: number }[][] = [];
  values.forEach((v, i) => {
    if (v === null) return;
    const last = segments[segments.length - 1];
    if (last && last[last.length - 1].i === i - 1) last.push({ i, v });
    else segments.push([{ i, v }]);
  });
  const line = (seg: { i: number; v: number }[]) => seg.map((p, k) => `${k ? 'L' : 'M'}${px(p.i)},${py(p.v)}`).join('');
  const area = (seg: { i: number; v: number }[]) => `${line(seg)}L${px(seg[seg.length - 1].i)},${PAD.top + plotH}L${px(seg[0].i)},${PAD.top + plotH}Z`;
  const gradientId = `trend-${metric}`;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round((e.clientX - box.left - PAD.left) / (step || 1));
    setHover(Math.min(days.length - 1, Math.max(0, i)));
  };

  return (
    <div ref={ref} className="relative" onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={`${label} per day`} onPointerMove={onMove} tabIndex={0} onKeyDown={(e) => {
          if (e.key === 'ArrowRight') setHover((h) => Math.min(days.length - 1, (h ?? -1) + 1));
          if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? days.length) - 1));
        }} onBlur={() => setHover(null)} className="outline-none">
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={SERIES.primary} stopOpacity={0.18} />
              <stop offset="100%" stopColor={SERIES.primary} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Axes width={width} max={max} ticks={[0, max / 2, max]} labels={days.map((d, i) => (i % every === 0 ? { x: px(i), text: dayLabel(d.date) } : null)).filter((l): l is { x: number; text: string } => !!l)} />
          {segments.map((seg) => (
            <g key={seg[0].i}>
              {seg.length > 1 && <path d={area(seg)} fill={`url(#${gradientId})`} />}
              {seg.length > 1 ? <path d={line(seg)} fill="none" stroke={SERIES.primary} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /> : <circle cx={px(seg[0].i)} cy={py(seg[0].v)} r={4} fill={SERIES.primary} stroke={SURFACE} strokeWidth={2} />}
            </g>
          ))}
          {hover !== null && (
            <g aria-hidden>
              <line x1={px(hover)} x2={px(hover)} y1={PAD.top} y2={PAD.top + plotH} stroke="rgba(32,33,42,0.25)" strokeDasharray="3 3" />
              {values[hover] !== null && <circle cx={px(hover)} cy={py(values[hover]!)} r={5} fill={SERIES.primary} stroke={SURFACE} strokeWidth={2} />}
            </g>
          )}
        </svg>
      )}
      {hover !== null && days[hover] && (
        <Tooltip x={px(hover)} y={values[hover] !== null ? py(values[hover]!) : PAD.top + plotH / 2} width={width}>
          <p className="mb-1 text-white/60">{dayLabel(days[hover].date, { weekday: 'short', month: 'short', day: 'numeric' })}</p>
          {values[hover] !== null ? (
            <>
              <TipRow color={SERIES.primary} label={`${label.toLowerCase()} so far`} value={fmtFull(values[hover]!)} />
              <span className="mt-0.5 block text-white/60">
                {added[hover] !== null
                  ? `+${fmtFull(added[hover]!)} from ${days[hover].published} post${days[hover].published === 1 ? '' : 's'} this day`
                  : days[hover].published
                    ? 'This day’s posts: not reported yet'
                    : 'No posts this day'}
              </span>
            </>
          ) : (
            <span className="text-white/70">{days[hover].published ? 'Not reported yet' : 'No posts yet'}</span>
          )}
        </Tooltip>
      )}
    </div>
  );
}

export type DonutSlice = { key: string; label: string; value: number; color: string; icon?: ReactNode; detail?: string };

/** Share of a total by platform. 2px surface gaps between segments; legend lists every value. */
export function Donut({ slices, centerLabel, format = fmtCompact }: { slices: DonutSlice[]; centerLabel: string; format?: (n: number) => string }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = slices.reduce((a, s) => a + s.value, 0);
  const size = 180;
  const r = 80;
  const inner = 54;
  const c = size / 2;
  let angle = -Math.PI / 2;
  const arcs = slices.map((s) => {
    const sweep = total ? (s.value / total) * Math.PI * 2 : 0;
    const a0 = angle;
    angle += sweep;
    return { ...s, a0, a1: angle, sweep };
  });
  const point = (a: number, rad: number) => [c + rad * Math.cos(a), c + rad * Math.sin(a)];
  const arcPath = (a0: number, a1: number) => {
    if (a1 - a0 >= Math.PI * 2 - 1e-6) a1 = a0 + Math.PI * 2 - 1e-4;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const [x0, y0] = point(a0, r);
    const [x1, y1] = point(a1, r);
    const [x2, y2] = point(a1, inner);
    const [x3, y3] = point(a0, inner);
    return `M${x0},${y0}A${r},${r} 0 ${large} 1 ${x1},${y1}L${x2},${y2}A${inner},${inner} 0 ${large} 0 ${x3},${y3}Z`;
  };
  const active = arcs.find((a) => a.key === hover);

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative shrink-0" onPointerLeave={() => setHover(null)}>
        <svg width={size} height={size} role="img" aria-label={`${centerLabel} by platform`}>
          {total === 0 && <circle cx={c} cy={c} r={(r + inner) / 2} fill="none" stroke={GRID} strokeWidth={r - inner} />}
          {arcs.map((a) =>
            a.sweep > 0 ? (
              <path
                key={a.key}
                d={arcPath(a.a0, a.a1)}
                fill={a.color}
                stroke={SURFACE}
                strokeWidth={2}
                opacity={hover && hover !== a.key ? 0.45 : 1}
                tabIndex={0}
                aria-label={`${a.label}: ${format(a.value)} (${Math.round((a.value / total) * 100)}%)`}
                onPointerEnter={() => setHover(a.key)}
                onFocus={() => setHover(a.key)}
                onBlur={() => setHover(null)}
                className="cursor-default outline-none transition-opacity"
              />
            ) : null,
          )}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-xl font-bold tracking-tight text-[#20212A]">{format(active ? active.value : total)}</span>
          <span className="max-w-[90px] text-[11px] leading-tight text-[#20212A]/50">{active ? active.label : centerLabel}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 space-y-1.5">
        {arcs.map((a) => (
          <li
            key={a.key}
            onPointerEnter={() => setHover(a.key)}
            onPointerLeave={() => setHover(null)}
            className={cn('flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-sm transition', hover === a.key && 'bg-[#F7F6FA]')}
          >
            <span className="size-2.5 shrink-0 rounded-sm" style={{ background: a.color }} />
            {a.icon}
            <span className="min-w-0 flex-1 truncate font-medium text-[#20212A]">{a.label}</span>
            <span className="font-semibold tabular-nums text-[#20212A]">{format(a.value)}</span>
            <span className="w-10 text-right text-xs tabular-nums text-[#20212A]/45">{total ? `${Math.round((a.value / total) * 100)}%` : '–'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
