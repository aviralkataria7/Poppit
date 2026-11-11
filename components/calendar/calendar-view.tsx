'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, Globe, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { zonedTimeToUtc } from '@/lib/orchestration/repeat';
import type { Post } from '@/lib/posts/types';
import { card } from '@/components/posts/platforms';
import { CreatePostMenu } from '@/components/posts/create-post-menu';
import { PostChip, PostBlock } from './post-card';
import { PostPanel } from './post-panel';
import { addDays, addMonths, canonicalZone, hourLabel, label, monthGrid, pad, partsIn, rangeLabel, sameMonth, weekDays } from './time';

// The Calendar: every post in the campaign that has a time, by month or by week, in the viewer's
// own time zone. Drag a scheduled post to another day (month view) or hour (week view) to
// reschedule it: the post is saved and queued for the new time (POST …/reschedule), with the
// card moving at once and going back if that fails. Click a post for its preview and details.

type View = 'month' | 'week';

const noSubscribe = () => () => {};
const viewerZone = () => canonicalZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
const ACCENT = '#2E8FE6';
const HOUR_PX = 64;

export function CalendarView({ posts: initial, unscheduled, campaignName }: { posts: Post[]; unscheduled: number; campaignName: string }) {
  const router = useRouter();
  // The time zone is only known in the browser; the server renders a placeholder.
  const timeZone = useSyncExternalStore(noSubscribe, viewerZone, () => null);
  const [posts, setPosts] = useState(initial);
  useEffect(() => setPosts(initial), [initial]);

  const [view, setView] = useState<View>('month');
  const [anchor, setAnchor] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const today = timeZone ? partsIn(Date.now(), timeZone).date : null;
  const current = anchor ?? today;

  // Each post's place in the viewer's zone.
  const placed = useMemo(() => {
    if (!timeZone) return [];
    return posts
      .map((p) => ({ post: p, ...partsIn(p.scheduledAt!, timeZone) }))
      .sort((a, b) => a.post.scheduledAt! - b.post.scheduledAt!);
  }, [posts, timeZone]);
  const byDay = useMemo(() => {
    const map = new Map<string, typeof placed>();
    for (const p of placed) map.set(p.date, [...(map.get(p.date) ?? []), p]);
    return map;
  }, [placed]);

  const selected = posts.find((p) => p.id === selectedId) ?? null;

  if (!timeZone || !current || !today) {
    return <div className={cn(card, 'h-[70vh] animate-pulse')} aria-busy="true" />;
  }

  const days = view === 'month' ? monthGrid(current) : weekDays(current);
  const visible = placed.filter((p) => (view === 'month' ? sameMonth(p.date, current) : days.includes(p.date)));
  const title =
    view === 'month'
      ? label(current, { month: 'long', year: 'numeric' })
      : rangeLabel(days[0], days[6]);

  const step = (dir: 1 | -1) => setAnchor(view === 'month' ? addMonths(current, dir) : addDays(current, 7 * dir));

  /** Moves a post to a new local date and time (optimistic; reverts on failure). */
  const reschedule = async (post: Post, date: string, hour: number, minute: number) => {
    const time = `${pad(hour)}:${pad(minute)}`;
    const at = zonedTimeToUtc(date, time, timeZone);
    if (at === null) return;
    if (at === post.scheduledAt) return;
    if (at < Date.now() + 60_000) {
      setError('Pick a time in the future.');
      return;
    }
    setError(null);
    const before = post;
    setPosts((list) => list.map((p) => (p.id === post.id ? { ...p, scheduledAt: at, timeZone, scheduledLocal: { date, time } } : p)));
    setSaving((s) => new Set(s).add(post.id));
    try {
      const res = await fetch(`/api/posts/${encodeURIComponent(post.id)}/reschedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, time, timeZone }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.post) throw new Error(typeof data?.error === 'string' ? data.error : 'Could not reschedule the post.');
      setPosts((list) => list.map((p) => (p.id === post.id ? data.post : p)));
      router.refresh();
    } catch (e) {
      setPosts((list) => list.map((p) => (p.id === post.id ? before : p)));
      setError(e instanceof Error ? e.message : 'Could not reschedule the post.');
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(post.id);
        return next;
      });
    }
  };

  // ---- drag and drop ----
  const dragged = posts.find((p) => p.id === dragId) ?? null;
  const onDragStart = (post: Post) => (e: DragEvent) => {
    e.dataTransfer.setData('text/plain', post.id);
    e.dataTransfer.effectAllowed = 'move';
    setDragId(post.id);
  };
  const onDragEnd = () => {
    setDragId(null);
    setOverKey(null);
  };
  const dropZone = (key: string, target: (post: Post) => { date: string; hour: number; minute: number }) => ({
    onDragOver: (e: DragEvent) => {
      if (!dragged) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (overKey !== key) setOverKey(key);
    },
    onDragLeave: () => setOverKey((k) => (k === key ? null : k)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const post = dragged;
      onDragEnd();
      if (!post) return;
      const t = target(post);
      void reschedule(post, t.date, t.hour, t.minute);
    },
  });

  const chipProps = (post: Post) => ({
    post,
    timeZone,
    selected: post.id === selectedId,
    saving: saving.has(post.id),
    dragging: post.id === dragId,
    onSelect: () => setSelectedId(post.id),
    onDragStart: onDragStart(post),
    onDragEnd,
  });

  const agendaDay = selectedDay ?? today;
  const agenda = byDay.get(agendaDay) ?? [];

  return (
    <div className="animate-in fade-in slide-in-from-bottom-2 duration-500">
      <div className={cn('grid gap-6', selected && 'lg:grid-cols-[minmax(0,1fr)_400px]')}>
        <div className="min-w-0 space-y-4">
          {/* ---------- toolbar ---------- */}
          <section className={cn(card, 'flex flex-wrap items-center gap-3 p-3 sm:p-4')}>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => step(-1)} aria-label={view === 'month' ? 'Previous month' : 'Previous week'} className="flex size-10 items-center justify-center rounded-xl text-[#20212A]/60 transition hover:bg-[#F4F2F9] hover:text-[#20212A]">
                <ChevronLeft className="size-5" />
              </button>
              <button type="button" onClick={() => step(1)} aria-label={view === 'month' ? 'Next month' : 'Next week'} className="flex size-10 items-center justify-center rounded-xl text-[#20212A]/60 transition hover:bg-[#F4F2F9] hover:text-[#20212A]">
                <ChevronRight className="size-5" />
              </button>
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-lg font-bold tracking-tight text-[#20212A] sm:text-xl" aria-live="polite">
                {title}
              </h2>
              <p className="text-xs text-[#20212A]/50">
                {visible.length ? `${visible.length} post${visible.length === 1 ? '' : 's'} ${view === 'month' ? 'this month' : 'this week'}` : `Nothing scheduled ${view === 'month' ? 'this month' : 'this week'}`} · {campaignName}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setAnchor(null);
                setSelectedDay(today);
              }}
              className="inline-flex h-9 items-center rounded-xl px-3 text-sm font-semibold text-[#2E8FE6] ring-1 ring-[#2E8FE6]/25 transition hover:bg-[#E5F3FF]"
            >
              Today
            </button>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <span className="hidden items-center gap-1.5 rounded-xl bg-[#F7F6FA] px-2.5 py-1.5 text-xs font-medium text-[#20212A]/55 md:inline-flex" title="Times are shown in your time zone">
                <Globe className="size-3.5" /> {timeZone.replace(/_/g, ' ')}
              </span>
              <div role="tablist" aria-label="Calendar view" className="flex gap-1 rounded-xl bg-[#F4F2F9] p-1">
                {(
                  [
                    { v: 'month', label: 'Month', Icon: CalendarDays },
                    { v: 'week', label: 'Week', Icon: CalendarRange },
                  ] as const
                ).map(({ v, label: text, Icon }) => (
                  <button
                    key={v}
                    role="tab"
                    type="button"
                    aria-selected={view === v}
                    onClick={() => setView(v)}
                    className={cn('inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition', view === v ? 'bg-white text-[#2E8FE6] shadow-sm' : 'text-[#20212A]/50 hover:text-[#20212A]')}
                  >
                    <Icon className="size-4" /> {text}
                  </button>
                ))}
              </div>
              <CreatePostMenu />
            </div>
          </section>

          {error && (
            <p className="flex items-center gap-2 rounded-2xl bg-[#FFF4F4] px-4 py-2.5 text-sm text-[#B42318]" role="alert">
              <span className="min-w-0 flex-1">{error}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setError(null)} className="rounded-lg p-1 hover:bg-[#B42318]/10">
                <X className="size-4" />
              </button>
            </p>
          )}

          {posts.length === 0 ? (
            <EmptyState unscheduled={unscheduled} />
          ) : view === 'month' ? (
            <>
              <section className={cn(card, 'overflow-hidden p-2 sm:p-3')}>
                <div className="grid grid-cols-7 pb-2 text-center text-[11px] font-semibold uppercase tracking-wide text-[#20212A]/40">
                  {days.slice(0, 7).map((d) => (
                    <span key={d}>
                      <span className="sm:hidden">{label(d, { weekday: 'narrow' })}</span>
                      <span className="hidden sm:inline">{label(d, { weekday: 'short' })}</span>
                    </span>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                  {days.map((day) => {
                    const items = byDay.get(day) ?? [];
                    const inMonth = sameMonth(day, current);
                    const isToday = day === today;
                    const past = day < today;
                    // Keep the post's time of day; only the date changes.
                    const zone = dropZone(`m:${day}`, (p) => ({ ...partsIn(p.scheduledAt!, timeZone), date: day }));
                    return (
                      <div
                        key={day}
                        {...zone}
                        onClick={() => setSelectedDay(day)}
                        className={cn(
                          'group relative flex min-h-[64px] cursor-default flex-col rounded-xl p-1 transition sm:min-h-[124px] sm:rounded-2xl sm:p-1.5',
                          inMonth ? 'bg-[#FAF9FD]' : 'bg-transparent',
                          selectedDay === day && 'ring-2 ring-[#2E8FE6]/40',
                          overKey === `m:${day}` && (past ? 'bg-[#FFF4F4] ring-2 ring-[#B42318]/30' : 'bg-[#E5F3FF] ring-2 ring-[#2E8FE6]'),
                        )}
                      >
                        <span
                          className={cn(
                            'mb-1 flex size-6 items-center justify-center self-start rounded-full text-xs font-semibold sm:size-7',
                            isToday ? 'bg-[#2E8FE6] text-white' : inMonth ? 'text-[#20212A]/70' : 'text-[#20212A]/25',
                          )}
                        >
                          {Number(day.slice(8))}
                        </span>
                        {/* Small screens: dots; larger: cards. */}
                        <div className="flex flex-wrap gap-0.5 sm:hidden">
                          {items.slice(0, 4).map(({ post }) => (
                            <span key={post.id} className="size-1.5 rounded-full" style={{ background: ACCENT }} />
                          ))}
                        </div>
                        <div className="hidden min-w-0 flex-col gap-1 sm:flex">
                          {items.slice(0, 3).map(({ post }) => (
                            <PostChip key={post.id} {...chipProps(post)} compact={Boolean(selected)} />
                          ))}
                          {items.length > 3 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setAnchor(day);
                                setView('week');
                              }}
                              className="rounded-lg px-1.5 py-0.5 text-left text-[11px] font-semibold text-[#2E8FE6] hover:bg-[#E5F3FF]"
                            >
                              +{items.length - 3} more
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Small screens: the chosen day's posts as a list. */}
              <section className={cn(card, 'space-y-2 p-4 sm:hidden')}>
                <h3 className="text-sm font-semibold text-[#20212A]">{label(agendaDay, { weekday: 'long', month: 'short', day: 'numeric' })}</h3>
                {agenda.length ? agenda.map(({ post }) => <PostChip key={post.id} {...chipProps(post)} roomy />) : <p className="text-sm text-[#20212A]/45">Nothing scheduled this day.</p>}
              </section>
            </>
          ) : (
            <WeekGrid
              days={days}
              today={today}
              byDay={byDay}
              overKey={overKey}
              dropZone={dropZone}
              renderPost={(post, top) => <PostBlock key={post.id} {...chipProps(post)} style={{ top }} />}
              timeZone={timeZone}
            />
          )}
          {posts.length > 0 && (
            <p className="px-1 text-xs text-[#20212A]/45">
              Drag a scheduled post to another {view === 'month' ? 'day' : 'day or hour'} to reschedule it, or open it and pick a new time. Published posts stay where they went out.
            </p>
          )}
        </div>

        {/* ---------- preview ---------- */}
        {selected && (
          <>
            <div className="fixed inset-0 z-40 bg-[#20212A]/30 backdrop-blur-[2px] lg:hidden" onClick={() => setSelectedId(null)} aria-hidden />
            <aside className="fixed inset-y-0 right-0 z-50 w-full max-w-[420px] overflow-y-auto bg-[#F4F2F9] p-3 shadow-2xl animate-in slide-in-from-right duration-300 lg:sticky lg:inset-auto lg:top-[84px] lg:z-auto lg:max-h-[calc(100vh-100px)] lg:w-auto lg:max-w-none lg:bg-transparent lg:p-0 lg:shadow-none lg:self-start">
              <PostPanel
                key={`${selected.id}-${selected.scheduledAt}`}
                post={selected}
                timeZone={timeZone}
                saving={saving.has(selected.id)}
                onClose={() => setSelectedId(null)}
                onReschedule={(date, time) => {
                  const [h, m] = time.split(':').map(Number);
                  void reschedule(selected, date, h, m);
                }}
                onDeleted={() => {
                  setPosts((list) => list.filter((p) => p.id !== selected.id));
                  setSelectedId(null);
                  router.refresh();
                }}
              />
            </aside>
          </>
        )}
      </div>
    </div>
  );
}

function EmptyState({ unscheduled }: { unscheduled: number }) {
  return (
    <section className={cn(card, 'relative flex flex-col items-center overflow-hidden px-6 py-16 text-center')}>
      <div aria-hidden className="pointer-events-none absolute -top-24 size-80 rounded-full bg-[#E5F3FF] opacity-70 blur-3xl" />
      <span className="relative flex size-14 items-center justify-center rounded-2xl bg-[#E5F3FF] text-[#2E8FE6]">
        <CalendarDays className="size-6" />
      </span>
      <p className="relative mt-4 font-semibold text-[#20212A]">Your calendar is clear</p>
      <p className="relative mt-1 max-w-sm text-sm text-[#20212A]/50">
        Schedule a post and it shows up here, on its day and time.
        {unscheduled > 0 && ` You have ${unscheduled} unscheduled post${unscheduled === 1 ? '' : 's'} on the Posts page.`}
      </p>
      <div className="relative mt-6">
        <CreatePostMenu />
      </div>
    </section>
  );
}

type Placed = { post: Post; date: string; hour: number; minute: number };

function WeekGrid({
  days,
  today,
  byDay,
  overKey,
  dropZone,
  renderPost,
  timeZone,
}: {
  days: string[];
  today: string;
  byDay: Map<string, Placed[]>;
  overKey: string | null;
  dropZone: (key: string, target: (post: Post) => { date: string; hour: number; minute: number }) => object;
  renderPost: (post: Post, top: number) => React.ReactNode;
  timeZone: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  // Open at the first post of the week (or 8am).
  const firstHour = Math.min(8, ...days.flatMap((d) => (byDay.get(d) ?? []).map((p) => p.hour)));
  useEffect(() => {
    scroller.current?.scrollTo({ top: Math.max(0, firstHour - 1) * HOUR_PX });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per week shown
  }, [days[0]]);
  const now = partsIn(Date.now(), timeZone);

  return (
    <section className={cn(card, 'overflow-hidden')}>
      <div ref={scroller} className="max-h-[70vh] overflow-auto">
        <div className="min-w-[760px]">
          <div className="sticky top-0 z-20 grid grid-cols-[56px_repeat(7,minmax(0,1fr))] border-b border-[#20212A]/[0.06] bg-white/95 backdrop-blur">
            <span />
            {days.map((d) => (
              <div key={d} className="flex flex-col items-center py-2.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[#20212A]/40">{label(d, { weekday: 'short' })}</span>
                <span className={cn('mt-0.5 flex size-8 items-center justify-center rounded-full text-sm font-bold', d === today ? 'bg-[#2E8FE6] text-white' : 'text-[#20212A]')}>{Number(d.slice(8))}</span>
              </div>
            ))}
          </div>
          <div className="relative grid grid-cols-[56px_repeat(7,minmax(0,1fr))]">
            <div>
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="relative border-b border-transparent pr-2 text-right text-[10px] font-medium text-[#20212A]/35" style={{ height: HOUR_PX }}>
                  <span className="relative -top-1.5">{h === 0 ? '' : hourLabel(h)}</span>
                </div>
              ))}
            </div>
            {days.map((d) => {
              const items = byDay.get(d) ?? [];
              return (
                <div key={d} className={cn('relative border-l border-[#20212A]/[0.05]', d === today && 'bg-[#2E8FE6]/[0.025]')}>
                  {Array.from({ length: 24 }, (_, h) => {
                    const key = `w:${d}:${h}`;
                    const past = d < today || (d === today && h < now.hour);
                    return (
                      <div
                        key={h}
                        {...dropZone(key, (p) => ({ date: d, hour: h, minute: partsIn(p.scheduledAt!, timeZone).minute }))}
                        className={cn('border-b border-[#20212A]/[0.05] transition', past && 'bg-[#20212A]/[0.015]', overKey === key && (past ? 'bg-[#FFF4F4]' : 'bg-[#E5F3FF]'))}
                        style={{ height: HOUR_PX }}
                      />
                    );
                  })}
                  {/* Posts, at their time; several in the same hour stack below each other. */}
                  {items.map((p, i) => {
                    const sameHourBefore = items.slice(0, i).filter((q) => q.hour === p.hour).length;
                    return renderPost(p.post, p.hour * HOUR_PX + (p.minute / 60) * HOUR_PX + sameHourBefore * 30);
                  })}
                  {d === today && (
                    <div className="pointer-events-none absolute inset-x-0 z-10 flex items-center" style={{ top: now.hour * HOUR_PX + (now.minute / 60) * HOUR_PX }}>
                      <span className="-ml-1 size-2 rounded-full bg-[#FF5C5C]" />
                      <span className="h-px flex-1 bg-[#FF5C5C]" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <p className="flex items-center gap-1.5 border-t border-[#20212A]/[0.05] px-4 py-2 text-[11px] text-[#20212A]/45">
        <Globe className="size-3" /> Times in {timeZone.replace(/_/g, ' ')}
      </p>
    </section>
  );
}
