'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Inbox, Link2, Loader2, MessageCircle, RefreshCw, Reply, Send } from 'lucide-react';
import { cn } from '@/lib/utils';
import { card } from '@/components/posts/platforms';
import { socialMeta } from '@/components/integrations/social-platforms';
import type { InboxComment, InboxConversation, InboxMessage } from '@/lib/inbox';

// The inbox: comments on your YouTube and Instagram posts and your Instagram direct messages,
// answered from here. Everything is read live from the platforms.

type Tab = 'comments' | 'messages';

function ago(ms: number) {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function useLoad<T>(url: string | null, key: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!url) return;
    setLoading(true);
    setError(null);
    const res = await fetch(url, { cache: 'no-store' }).catch(() => null);
    const body = await res?.json().catch(() => null);
    setLoading(false);
    if (!res?.ok) return setError(typeof body?.error === 'string' ? body.error : 'Couldn’t load it. Please try again.');
    setData((key ? body?.[key] : body) ?? null);
  }, [url, key]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, loading, reload: load };
}

export function InboxView({ connected, hasInstagram }: { connected: boolean; hasInstagram: boolean }) {
  const [tab, setTab] = useState<Tab>('comments');
  if (!connected) {
    return (
      <section className={cn(card, 'flex flex-col items-center px-6 py-16 text-center animate-in fade-in')}>
        <span className="flex size-14 items-center justify-center rounded-2xl bg-[#FFEDD5] text-[#F97316]">
          <Inbox className="size-6" />
        </span>
        <p className="mt-4 font-semibold text-[#20212A]">Connect YouTube or Instagram to answer comments and messages</p>
        <p className="mt-1 max-w-md text-sm text-[#20212A]/50">Comments on your posts and your Instagram messages show up here, and you reply without leaving Poppit.</p>
        <Link href="/dashboard/settings/integrations" className="mt-6 inline-flex h-11 items-center gap-2 rounded-2xl bg-[#20212A] px-5 text-sm font-semibold text-white">
          <Link2 className="size-4" /> Connect accounts
        </Link>
      </section>
    );
  }
  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
      <div role="tablist" aria-label="Inbox" className="flex w-fit gap-1 rounded-2xl bg-white p-1 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04]">
        {(
          [
            ['comments', 'Comments'],
            ['messages', 'Messages'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn('inline-flex h-9 items-center rounded-xl px-3.5 text-sm font-medium transition', tab === k ? 'bg-[#F4F2F9] text-[#20212A] shadow-sm ring-1 ring-[#20212A]/5' : 'text-[#20212A]/55 hover:text-[#20212A]')}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'comments' ? <Comments /> : hasInstagram ? <Messages /> : <NoInstagram />}
    </div>
  );
}

function Problem({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className={cn(card, 'flex flex-wrap items-center gap-3 p-5 text-sm text-[#B42318]')}>
      <span className="min-w-0 flex-1">{text}</span>
      <button type="button" onClick={onRetry} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#F4F2F9] px-3 font-semibold text-[#20212A]">
        <RefreshCw className="size-4" /> Try again
      </button>
    </div>
  );
}

function NoInstagram() {
  return (
    <section className={cn(card, 'px-6 py-14 text-center')}>
      <MessageCircle className="mx-auto size-7 text-[#20212A]/30" />
      <p className="mt-3 font-semibold text-[#20212A]">Connect Instagram for messages</p>
      <p className="mt-1 text-sm text-[#20212A]/50">Direct messages come from Instagram. Connect it in Settings → Integrations.</p>
    </section>
  );
}

function Comments() {
  const { data: body, error, loading, reload } = useLoad<{ comments: InboxComment[]; problems: string[] }>('/api/inbox/comments', null);
  const data = body?.comments ?? null;
  const problems = body?.problems ?? [];
  if (error) return <Problem text={error} onRetry={reload} />;
  if (!data) return <div className={cn(card, 'flex h-40 items-center justify-center text-sm text-[#20212A]/50')}>{loading ? <Loader2 className="size-5 animate-spin" /> : null}</div>;

  const top = data.filter((c) => !c.parentCommentId);
  const replies = (id: string) => data.filter((c) => c.parentCommentId === id).sort((a, b) => a.createdAt - b.createdAt);
  const notes = problems.length > 0 && (
    <div className="space-y-2">
      {problems.map((p) => (
        <p key={p} role="alert" className="rounded-2xl bg-[#FFF4F4] px-4 py-2.5 text-sm text-[#B42318]">
          {p}
        </p>
      ))}
    </div>
  );
  if (!top.length) {
    return (
      <div className="space-y-3">
        {notes}
        <section className={cn(card, 'px-6 py-14 text-center')}>
          <MessageCircle className="mx-auto size-7 text-[#20212A]/30" />
          <p className="mt-3 font-semibold text-[#20212A]">No comments yet</p>
          <p className="mt-1 text-sm text-[#20212A]/50">Comments on your YouTube and Instagram posts appear here.</p>
        </section>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {notes}
      <div className="flex justify-end">
        <button type="button" onClick={reload} disabled={loading} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-3 text-sm font-semibold text-[#20212A] ring-1 ring-[#20212A]/[0.06]">
          <RefreshCw className={cn('size-4', loading && 'animate-spin')} /> Refresh
        </button>
      </div>
      {top.map((c) => (
        <CommentCard key={c.id} comment={c} replies={replies(c.id)} onSent={reload} />
      ))}
    </div>
  );
}

function CommentCard({ comment, replies, onSent }: { comment: InboxComment; replies: InboxComment[]; onSent: () => void }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const meta = socialMeta(comment.platform);
  const canReply = !comment.isAuthor && (comment.platform === 'instagram' || comment.platform === 'youtube');

  const send = async () => {
    setBusy(true);
    setNote(null);
    const res = await fetch('/api/inbox/comments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ platform: comment.platform, parentCommentId: comment.id, text }) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) return setNote({ ok: false, text: typeof data?.error === 'string' ? data.error : 'Couldn’t send the reply.' });
    setText('');
    setOpen(false);
    setNote({ ok: true, text: data?.message ?? 'Reply posted.' });
    setTimeout(onSent, 2500);
  };

  return (
    <article className={cn(card, 'p-4 sm:p-5')}>
      <div className="flex gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full" style={{ background: meta.tint, color: meta.color }}>
          <meta.Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm">
            <strong className="font-semibold text-[#20212A]">{comment.isAuthor ? 'You' : (comment.author ?? 'Someone')}</strong>
            <span className="text-[#20212A]/45"> · {ago(comment.createdAt)}</span>
          </p>
          <p className="mt-1 whitespace-pre-line text-[15px] text-[#20212A]">{comment.text}</p>
          {comment.post && (
            <p className="mt-2 flex items-center gap-2 rounded-xl bg-[#FAF9FD] px-2.5 py-1.5 text-xs text-[#20212A]/55">
              <span className="truncate">On: “{comment.post.text.split('\n')[0]}”</span>
              {comment.post.url && (
                <a href={comment.post.url} target="_blank" rel="noopener noreferrer" aria-label="Open the post" className="shrink-0 text-[#2E8FE6]">
                  <ExternalLink className="size-3.5" />
                </a>
              )}
            </p>
          )}
          {replies.length > 0 && (
            <ul className="mt-3 space-y-2 border-l-2 border-[#20212A]/[0.06] pl-3">
              {replies.map((r) => (
                <li key={r.id} className="text-sm">
                  <strong className="font-semibold text-[#20212A]">{r.isAuthor ? 'You' : (r.author ?? 'Someone')}</strong>{' '}
                  <span className="text-[#20212A]/80">{r.text}</span>
                  {r.status && r.status !== 'posted' && <span className={cn('ml-2 text-xs', r.status === 'failed' ? 'text-[#B42318]' : 'text-[#B87A00]')}>{r.status === 'failed' ? `Failed${r.error ? `: ${r.error}` : ''}` : 'Sending…'}</span>}
                </li>
              ))}
            </ul>
          )}
          {canReply &&
            (open ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <textarea
                  id={`reply-${comment.id}`}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={2}
                  maxLength={2200}
                  aria-label={`Reply to ${comment.author ?? 'comment'}`}
                  className="min-w-0 flex-1 resize-y rounded-xl bg-[#F7F6FA] px-3 py-2 text-sm outline-none ring-1 ring-[#20212A]/[0.06] focus:bg-white focus:ring-2 focus:ring-[#F97316]/40"
                  placeholder="Write a reply…"
                />
                <button type="button" onClick={send} disabled={busy || !text.trim()} className="inline-flex h-10 items-center gap-1.5 self-end rounded-xl bg-[#20212A] px-4 text-sm font-semibold text-white disabled:opacity-40">
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Reply
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setOpen(true)} className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-semibold text-[#F97316] hover:bg-[#FFEDD5]">
                <Reply className="size-4" /> Reply
              </button>
            ))}
          {note && <p className={cn('mt-2 text-xs', note.ok ? 'text-[#1FA97A]' : 'text-[#B42318]')}>{note.text}</p>}
        </div>
      </div>
    </article>
  );
}

function Messages() {
  const { data: convos, error, loading, reload } = useLoad<InboxConversation[]>('/api/inbox/messages', 'conversations');
  const [openId, setOpenId] = useState<string | null>(null);
  const active = convos?.find((c) => c.id === openId) ?? null;

  if (error) return <Problem text={error} onRetry={reload} />;
  if (!convos) return <div className={cn(card, 'flex h-40 items-center justify-center')}>{loading && <Loader2 className="size-5 animate-spin text-[#20212A]/40" />}</div>;
  if (!convos.length) {
    return (
      <section className={cn(card, 'px-6 py-14 text-center')}>
        <MessageCircle className="mx-auto size-7 text-[#20212A]/30" />
        <p className="mt-3 font-semibold text-[#20212A]">No messages yet</p>
        <p className="mt-1 text-sm text-[#20212A]/50">Your Instagram direct messages appear here. You can reply once someone has written to you.</p>
      </section>
    );
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
      <ul className={cn(card, 'max-h-[70vh] overflow-y-auto p-2', active && 'hidden lg:block')}>
        {convos.map((c) => {
          const meta = socialMeta(c.platform);
          return (
            <li key={c.id}>
              <button type="button" onClick={() => setOpenId(c.id)} aria-pressed={c.id === openId} className={cn('flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition', c.id === openId ? 'bg-[#F4F2F9]' : 'hover:bg-[#F7F6FA]')}>
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full" style={{ background: meta.tint, color: meta.color }}>
                  <meta.Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-[#20212A]">{c.participants.join(', ') || 'Conversation'}</span>
                  <span className="block text-xs text-[#20212A]/45">{ago(c.updatedAt)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {active ? <Thread key={active.id} conversation={active} onBack={() => setOpenId(null)} /> : <div className={cn(card, 'hidden items-center justify-center p-10 text-sm text-[#20212A]/45 lg:flex')}>Choose a conversation</div>}
    </div>
  );
}

function Thread({ conversation, onBack }: { conversation: InboxConversation; onBack: () => void }) {
  const { data, error, loading, reload } = useLoad<InboxMessage[]>(`/api/inbox/messages?conversationId=${encodeURIComponent(conversation.id)}`, 'messages');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const canReply = Boolean(data?.some((m) => m.direction === 'incoming'));

  const send = async () => {
    setBusy(true);
    setNote(null);
    const res = await fetch('/api/inbox/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: conversation.id, text }),
    }).catch(() => null);
    const body = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) return setNote({ ok: false, text: typeof body?.error === 'string' ? body.error : 'Couldn’t send the message.' });
    setText('');
    setNote({ ok: true, text: body?.message ?? 'Message sent.' });
    setTimeout(reload, 2500);
  };

  return (
    <section className={cn(card, 'flex max-h-[70vh] min-h-[360px] flex-col')}>
      <div className="flex items-center gap-2 border-b border-[#20212A]/[0.06] px-4 py-3">
        <button type="button" onClick={onBack} className="rounded-lg px-2 py-1 text-sm text-[#20212A]/60 hover:bg-[#F4F2F9] lg:hidden">
          Back
        </button>
        <h2 className="min-w-0 flex-1 truncate font-semibold text-[#20212A]">{conversation.participants.join(', ') || 'Conversation'}</h2>
        <button type="button" onClick={reload} aria-label="Refresh" className="rounded-lg p-1.5 text-[#20212A]/50 hover:bg-[#F4F2F9]">
          <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
        {error ? (
          <p className="text-sm text-[#B42318]">{error}</p>
        ) : !data ? (
          <Loader2 className="mx-auto size-5 animate-spin text-[#20212A]/40" />
        ) : (
          data.map((m) => (
            <div key={m.id} className={cn('flex', m.direction === 'outgoing' ? 'justify-end' : 'justify-start')}>
              <div className={cn('max-w-[80%] rounded-2xl px-3.5 py-2 text-sm', m.direction === 'outgoing' ? 'bg-[#20212A] text-white' : 'bg-[#F4F2F9] text-[#20212A]')}>
                <p className="whitespace-pre-line">{m.text || '(attachment)'}</p>
                <p className={cn('mt-0.5 text-[10px]', m.direction === 'outgoing' ? 'text-white/55' : 'text-[#20212A]/40')}>
                  {ago(m.createdAt)}
                  {m.status === 'failed' ? ' · failed' : m.status && m.status !== 'sent' && m.direction === 'outgoing' ? ' · sending' : ''}
                </p>
              </div>
            </div>
          ))
        )}
      </div>
      <div className="border-t border-[#20212A]/[0.06] p-3">
        {canReply ? (
          <div className="flex flex-wrap items-end gap-2">
            <textarea
              id={`dm-${conversation.id}`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={1}
              maxLength={1000}
              aria-label="Message"
              placeholder="Write a message…"
              className="min-w-0 flex-1 resize-none rounded-xl bg-[#F7F6FA] px-3 py-2.5 text-sm outline-none ring-1 ring-[#20212A]/[0.06] focus:bg-white focus:ring-2 focus:ring-[#F97316]/40"
            />
            <button type="button" onClick={send} disabled={busy || !text.trim()} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#20212A] px-4 text-sm font-semibold text-white disabled:opacity-40">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} Send
            </button>
          </div>
        ) : (
          <p className="text-xs text-[#20212A]/45">You can reply once they’ve written to you.</p>
        )}
        {note && <p className={cn('mt-2 text-xs', note.ok ? 'text-[#1FA97A]' : 'text-[#B42318]')}>{note.text}</p>}
      </div>
    </section>
  );
}
