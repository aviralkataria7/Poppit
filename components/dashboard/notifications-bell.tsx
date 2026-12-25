'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Popover } from '@base-ui/react/popover';
import { AlertCircle, Bell, CheckCheck, CheckCircle2, HelpCircle, KeyRound, Send, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Notification, NotificationKind } from '@/lib/notifications';

// The bell in the header: what needs you and what finished (agents, plans, published posts).
// Polls every 30 seconds and when the tab comes back into view.

const KIND: Record<NotificationKind, { Icon: typeof Bell; color: string; tint: string }> = {
  needs_you: { Icon: KeyRound, color: '#B87A00', tint: '#FFF4D9' },
  question: { Icon: HelpCircle, color: '#7C5CFF', tint: '#EFEAFF' },
  plan_done: { Icon: Sparkles, color: '#1FA97A', tint: '#E2F7EE' },
  plan_failed: { Icon: AlertCircle, color: '#B42318', tint: '#FFF4F4' },
  post_published: { Icon: CheckCircle2, color: '#1FA97A', tint: '#E2F7EE' },
  post_failed: { Icon: Send, color: '#B42318', tint: '#FFF4F4' },
};

function ago(ms: number) {
  const s = Math.max(1, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function NotificationsBell() {
  const router = useRouter();
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/notifications', { cache: 'no-store' }).catch(() => null);
    if (!res?.ok) return;
    const data = await res.json().catch(() => null);
    if (!data) return;
    setItems(data.items ?? []);
    setUnread(data.unread ?? 0);
    setLoaded(true);
  }, []);

  // In the background only the unread count is checked (one read); the list loads when the bell opens.
  // Reloading the whole list every 30 seconds used up Firestore's free daily reads on its own.
  const loadCount = useCallback(async () => {
    const res = await fetch('/api/notifications?count=1', { cache: 'no-store' }).catch(() => null);
    if (!res?.ok) return;
    const data = await res.json().catch(() => null);
    if (typeof data?.unread === 'number') setUnread(data.unread);
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(() => document.visibilityState === 'visible' && loadCount(), 60_000);
    const onVisible = () => document.visibilityState === 'visible' && loadCount();
    document.addEventListener('visibilitychange', onVisible);
    return () => (clearInterval(timer), document.removeEventListener('visibilitychange', onVisible));
  }, [load, loadCount]);

  const markRead = async (body: object) => {
    await fetch('/api/notifications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    load();
  };

  const openItem = (n: Notification) => {
    setOpen(false);
    if (!n.read) {
      setItems((list) => list.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      setUnread((u) => Math.max(0, u - 1));
      void markRead({ ids: [n.id] });
    }
    router.push(n.href);
  };

  return (
    <Popover.Root open={open} onOpenChange={(o) => (setOpen(o), o && load())}>
      <Popover.Trigger
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        className="relative flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white text-[#20212A]/70 shadow-sm ring-1 ring-[#20212A]/5 transition hover:text-[#20212A] active:scale-95 data-[popup-open]:text-[#20212A]"
      >
        <Bell className="size-5" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#FF5C5C] px-1 text-[10px] font-bold text-white ring-2 ring-[#F4F2F9]">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={12} className="z-50">
          <Popover.Popup className="w-[min(380px,calc(100vw-24px))] origin-[var(--transform-origin)] overflow-hidden rounded-2xl bg-white shadow-[0_24px_60px_-20px_rgba(32,33,42,0.35)] ring-1 ring-[#20212A]/[0.08] outline-none transition-[opacity,scale] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
            <div className="flex items-center gap-2 border-b border-[#20212A]/[0.06] px-4 py-3">
              <Popover.Title className="flex-1 text-sm font-bold text-[#20212A]">Notifications</Popover.Title>
              {unread > 0 && (
                <button type="button" onClick={() => markRead({ all: true })} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#7C5CFF] hover:bg-[#EFEAFF]">
                  <CheckCheck className="size-3.5" /> Mark all read
                </button>
              )}
            </div>
            <div className="max-h-[420px] overflow-y-auto p-1.5">
              {!loaded ? (
                <p className="px-3 py-8 text-center text-sm text-[#20212A]/45">Loading…</p>
              ) : items.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
                  <span className="flex size-11 items-center justify-center rounded-2xl bg-[#F4F2F9] text-[#20212A]/40">
                    <Bell className="size-5" />
                  </span>
                  <p className="text-sm font-semibold text-[#20212A]">You’re all caught up</p>
                  <p className="text-xs text-[#20212A]/50">When an agent needs you, a plan finishes or a post goes out, it shows up here.</p>
                </div>
              ) : (
                items.map((n) => {
                  const k = KIND[n.kind] ?? KIND.plan_done;
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => openItem(n)}
                      className={cn('flex w-full items-start gap-3 rounded-xl p-2.5 text-left transition hover:bg-[#F7F6FA]', !n.read && 'bg-[#FAF9FD]')}
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl" style={{ background: k.tint, color: k.color }}>
                        <k.Icon className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cn('block text-sm text-[#20212A]', !n.read && 'font-semibold')}>{n.title}</span>
                        {n.body && <span className="line-clamp-2 block text-xs text-[#20212A]/55">{n.body}</span>}
                        <span className="mt-0.5 block text-[11px] text-[#20212A]/40">{ago(n.createdAt)}</span>
                      </span>
                      {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-[#FF5C5C]" aria-label="Unread" />}
                    </button>
                  );
                })
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
