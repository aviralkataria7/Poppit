'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Dialog } from '@base-ui/react/dialog';
import { Bot, CornerDownLeft, FileText, ListChecks, Loader2, Search, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ALL_NAV } from './nav';
import { AGENT_ROLES } from '@/lib/agent-roles';
import { thumbnail } from '@/lib/imagekit/transformations';

// Search (⌘K / Ctrl+K): pages and agents instantly, plus the open campaign's posts, AI drafts,
// plans and tasks from /api/search. Arrow keys move, Enter opens.

type Hit = { kind: 'page' | 'agent' | 'post' | 'draft' | 'task' | 'plan'; id: string; title: string; detail: string; href: string; image?: string | null };

const GROUPS: { kind: Hit['kind']; label: string }[] = [
  { kind: 'page', label: 'Pages' },
  { kind: 'agent', label: 'Agents' },
  { kind: 'post', label: 'Posts' },
  { kind: 'draft', label: 'AI drafts' },
  { kind: 'plan', label: 'Plans' },
  { kind: 'task', label: 'Tasks' },
];

const ICON = { page: FileText, agent: Bot, post: FileText, draft: Sparkles, plan: ListChecks, task: ListChecks } as const;

export function SearchPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [remote, setRemote] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // ⌘K / Ctrl+K anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Campaign content, debounced.
  useEffect(() => {
    if (!open) return;
    const term = q.trim();
    if (!term) {
      setRemote([]);
      return;
    }
    setLoading(true);
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      const res = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal }).catch(() => null);
      const data = await res?.json().catch(() => null);
      if (!ctrl.signal.aborted) {
        setRemote(Array.isArray(data?.hits) ? data.hits : []);
        setLoading(false);
      }
    }, 200);
    return () => (clearTimeout(t), ctrl.abort());
  }, [q, open]);

  const local = useMemo<Hit[]>(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const ok = (text: string) => terms.every((w) => text.toLowerCase().includes(w));
    const pages: Hit[] = [
      ...ALL_NAV.map((n) => ({ kind: 'page' as const, id: n.key, title: n.label, detail: n.description, href: n.href })),
      { kind: 'page', id: 'new-post', title: 'New post', detail: 'Write and schedule a post', href: '/dashboard/posts/new' },
      { kind: 'page', id: 'brand', title: 'Brand profile', detail: 'What every agent knows about your brand', href: '/dashboard/settings/brand' },
      { kind: 'page', id: 'integrations', title: 'Integrations', detail: 'Connect YouTube and Instagram', href: '/dashboard/settings/integrations' },
      { kind: 'page', id: 'profile', title: 'Profile', detail: 'Name, photo and time zone', href: '/dashboard/settings/profile' },
    ];
    const agents: Hit[] = AGENT_ROLES.map((r) => ({ kind: 'agent', id: r.id, title: r.name, detail: r.tagline, href: `/dashboard/agent?agent=${r.id}` }));
    const all = [...pages, ...agents];
    return terms.length ? all.filter((h) => ok(`${h.title} ${h.detail}`)) : pages.slice(0, 7);
  }, [q]);

  const hits = useMemo(() => GROUPS.flatMap((g) => [...local, ...remote].filter((h) => h.kind === g.kind)), [local, remote]);
  useEffect(() => setActive(0), [q]);

  const go = useCallback(
    (h: Hit) => {
      setOpen(false);
      setQ('');
      router.push(h.href);
    },
    [router],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(hits.length - 1, a + 1)));
    else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
    else if (e.key === 'Enter' && hits[active]) (e.preventDefault(), go(hits[active]));
  };

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  let index = -1;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="relative hidden h-11 w-full max-w-xs items-center gap-2.5 rounded-2xl bg-white pl-3.5 pr-3 text-left text-sm text-[#20212A]/40 shadow-sm ring-1 ring-[#20212A]/5 transition hover:ring-[#A98BFF]/50 md:flex"
        aria-label="Search posts, agents and pages"
      >
        <Search className="size-4" />
        <span className="flex-1">Search posts, agents…</span>
        <kbd className="rounded-md border border-[#20212A]/10 bg-[#F7F6FA] px-1.5 py-0.5 text-[10px] font-medium text-[#20212A]/50">⌘K</kbd>
      </button>
      <button type="button" onClick={() => setOpen(true)} aria-label="Search" className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white text-[#20212A]/70 shadow-sm ring-1 ring-[#20212A]/5 md:hidden">
        <Search className="size-5" />
      </button>

      <Dialog.Root open={open} onOpenChange={(o) => (setOpen(o), !o && setQ(''))}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-[#14151B]/40 backdrop-blur-[2px] transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
          <Dialog.Popup className="fixed left-1/2 top-[12vh] z-50 flex max-h-[70vh] w-[min(640px,calc(100vw-24px))] -translate-x-1/2 flex-col overflow-hidden rounded-3xl bg-white shadow-2xl ring-1 ring-[#20212A]/[0.08] outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
            <Dialog.Title className="sr-only">Search</Dialog.Title>
            <div className="flex items-center gap-3 border-b border-[#20212A]/[0.06] px-4">
              <Search className="size-5 text-[#20212A]/40" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Search posts, drafts, tasks, agents and pages…"
                aria-label="Search"
                className="h-14 min-w-0 flex-1 bg-transparent text-base text-[#20212A] outline-none placeholder:text-[#20212A]/35"
              />
              {loading && <Loader2 className="size-4 animate-spin text-[#20212A]/40" />}
            </div>
            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-2" role="listbox" aria-label="Results">
              {hits.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-[#20212A]/45">{q.trim() ? (loading ? 'Searching…' : `Nothing found for “${q.trim()}”.`) : 'Type to search.'}</p>
              ) : (
                GROUPS.map((g) => {
                  const rows = hits.filter((h) => h.kind === g.kind);
                  if (!rows.length) return null;
                  return (
                    <div key={g.kind} className="mb-1">
                      <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[#20212A]/40">{g.label}</p>
                      {rows.map((h) => {
                        index++;
                        const i = index;
                        const Icon = ICON[h.kind];
                        return (
                          <button
                            key={`${h.kind}-${h.id}`}
                            type="button"
                            role="option"
                            aria-selected={i === active}
                            data-index={i}
                            onMouseMove={() => setActive(i)}
                            onClick={() => go(h)}
                            className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition', i === active ? 'bg-[#F4F2F9]' : 'hover:bg-[#F7F6FA]')}
                          >
                            <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#F4F2F9] text-[#20212A]/55">
                              {h.image && !/\.(mp4|mov|webm)(\?|$)/i.test(h.image) ? (
                                // eslint-disable-next-line @next/next/no-img-element -- post media thumbnail
                                <img src={thumbnail(h.image, 80)} alt="" className="size-full object-cover" />
                              ) : (
                                <Icon className="size-4" />
                              )}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-[#20212A]">{h.title}</span>
                              <span className="block truncate text-xs text-[#20212A]/50">{h.detail}</span>
                            </span>
                            {i === active && <CornerDownLeft className="size-4 shrink-0 text-[#20212A]/35" />}
                          </button>
                        );
                      })}
                    </div>
                  );
                })
              )}
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
