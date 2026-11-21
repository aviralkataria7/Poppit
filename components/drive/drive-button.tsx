'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Link2, Loader2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DriveFile, DriveKind } from '@/lib/drive/files';

// "From Google Drive": pick files with Google's own picker (Drive connected), or paste a Drive link
// shared as "Anyone with the link". Poppit keeps only a reference; the file stays in the user's
// Drive and is read when a video is made.

/** Google Drive's mark (product identification for the integration). */
export function DriveIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 87.3 78" className={className} aria-hidden>
      <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
      <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47" />
      <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335" />
      <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
      <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
      <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
    </svg>
  );
}

const MIMES: Record<DriveKind, string[]> = {
  video: ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/x-m4v'],
  image: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic'],
  audio: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg'],
};

type PickerDoc = { id: string };
type PickerData = { action: string; docs?: PickerDoc[] };
type GoogleGlobal = {
  picker: {
    DocsView: new (viewId?: unknown) => { setMimeTypes(m: string): unknown; setIncludeFolders(b: boolean): unknown; setMode(m: unknown): unknown };
    ViewId: { DOCS: unknown };
    DocsViewMode: { GRID: unknown };
    Action: { PICKED: string; CANCEL: string };
    Feature: { MULTISELECT_ENABLED: unknown };
    PickerBuilder: new () => PickerBuilder;
  };
};
type PickerBuilder = {
  addView(v: unknown): PickerBuilder;
  setOAuthToken(t: string): PickerBuilder;
  setDeveloperKey(k: string): PickerBuilder;
  setAppId(id: string): PickerBuilder;
  setOrigin(o: string): PickerBuilder;
  setTitle(t: string): PickerBuilder;
  enableFeature(f: unknown): PickerBuilder;
  setCallback(cb: (d: PickerData) => void): PickerBuilder;
  build(): { setVisible(v: boolean): void };
};
declare global {
  interface Window {
    gapi?: { load(name: string, cb: () => void): void };
    google?: GoogleGlobal;
  }
}

let pickerReady: Promise<void> | null = null;
function loadPicker(): Promise<void> {
  pickerReady ??= new Promise<void>((resolve, reject) => {
    const done = () => window.gapi!.load('picker', () => resolve());
    if (window.gapi) return done();
    const s = document.createElement('script');
    s.src = 'https://apis.google.com/js/api.js';
    s.async = true;
    s.onload = done;
    s.onerror = () => {
      pickerReady = null;
      reject(new Error('Couldn’t load Google’s file picker. Check your connection and try again.'));
    };
    document.head.appendChild(s);
  });
  return pickerReady;
}

async function addToPoppit(body: { fileId: string } | { link: string }): Promise<DriveFile> {
  const res = await fetch('/api/drive/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  const data = await res?.json().catch(() => null);
  if (!res?.ok || !data?.file) throw new Error(typeof data?.error === 'string' ? data.error : 'Couldn’t add that Drive file.');
  return data.file as DriveFile;
}

type Status = { configured: boolean; pickerReady: boolean; connected: boolean; email: string | null };

export function DriveButton({
  kinds,
  multiple = false,
  onAdded,
  onError,
  disabled,
  label = 'From Google Drive',
  iconOnly = false,
  className,
  align = 'left',
}: {
  kinds: DriveKind[];
  multiple?: boolean;
  onAdded: (file: DriveFile) => void;
  onError?: (message: string) => void;
  disabled?: boolean;
  label?: string;
  iconOnly?: boolean;
  className?: string;
  /** Which side the panel opens towards. */
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState<null | 'pick' | 'link'>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    if (!status) {
      fetch('/api/drive', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((s) => s && setStatus(s))
        .catch(() => {});
    }
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && !document.querySelector('.picker-dialog')?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open, status]);

  const fail = (message: string) => {
    setError(message);
    onError?.(message);
  };

  const accept = (file: DriveFile) => {
    if (!kinds.includes(file.kind)) throw new Error(`That’s a${file.kind === 'image' ? 'n' : ''} ${file.kind}; pick ${kinds.join(' or ')}.`);
    onAdded(file);
  };

  const pick = async () => {
    setBusy('pick');
    setError(null);
    try {
      const res = await fetch('/api/drive/picker', { cache: 'no-store' });
      const cfg = await res.json().catch(() => null);
      if (!res.ok || !cfg?.accessToken) throw new Error(typeof cfg?.error === 'string' ? cfg.error : 'Connect Google Drive first.');
      await loadPicker();
      const g = window.google!.picker;
      const view = new g.DocsView(g.ViewId.DOCS);
      view.setMimeTypes(kinds.flatMap((k) => MIMES[k]).join(','));
      view.setIncludeFolders(true);
      view.setMode(g.DocsViewMode.GRID);
      let builder = new g.PickerBuilder()
        .addView(view)
        .setOAuthToken(cfg.accessToken)
        .setDeveloperKey(cfg.apiKey)
        .setAppId(cfg.appId)
        .setOrigin(window.location.origin)
        .setTitle(`Pick ${kinds.length === 1 ? `a${kinds[0] === 'image' ? 'n' : ''} ${kinds[0]}` : 'files'} for Poppit`);
      if (multiple) builder = builder.enableFeature(g.Feature.MULTISELECT_ENABLED);
      setOpen(false);
      builder
        .setCallback(async (data) => {
          if (data.action === g.Action.CANCEL) return setBusy(null);
          if (data.action !== g.Action.PICKED) return;
          try {
            for (const doc of (data.docs ?? []).slice(0, multiple ? 6 : 1)) accept(await addToPoppit({ fileId: doc.id }));
          } catch (e) {
            fail(e instanceof Error ? e.message : 'Couldn’t add that Drive file.');
            setOpen(true);
          } finally {
            setBusy(null);
          }
        })
        .build()
        .setVisible(true);
    } catch (e) {
      setBusy(null);
      fail(e instanceof Error ? e.message : 'Couldn’t open Google Drive.');
    }
  };

  const addLink = async () => {
    if (!link.trim()) return;
    setBusy('link');
    setError(null);
    try {
      accept(await addToPoppit({ link }));
      setLink('');
      setOpen(false);
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Couldn’t add that Drive file.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled || !!busy}
        aria-expanded={open}
        aria-label={iconOnly ? label : undefined}
        title={label}
        className={cn('inline-flex items-center justify-center gap-2 disabled:opacity-50', className)}
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <DriveIcon className="size-4" />}
        {!iconOnly && label}
      </button>
      {open && (
        <div className={cn('absolute bottom-full z-40 mb-2 w-[min(320px,calc(100vw-32px))] space-y-3 rounded-2xl bg-white p-3 text-left shadow-[0_18px_40px_-16px_rgba(32,33,42,0.45)] ring-1 ring-[#20212A]/[0.08]', align === 'right' ? 'right-0' : 'left-0')}>
          <div className="flex items-center gap-2">
            <DriveIcon className="size-4" />
            <p className="flex-1 text-sm font-semibold text-[#20212A]">Google Drive</p>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-1 text-[#20212A]/40 hover:bg-[#F4F2F9] hover:text-[#20212A]">
              <X className="size-3.5" />
            </button>
          </div>
          {!status ? (
            <Loader2 className="size-4 animate-spin text-[#20212A]/40" />
          ) : status.connected && status.pickerReady ? (
            <button type="button" onClick={pick} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#20212A] px-3 py-2.5 text-sm font-semibold text-white hover:bg-[#33343f]">
              Choose from my Drive
            </button>
          ) : status.connected ? (
            <p className="text-xs text-[#20212A]/55">Drive is connected ({status.email}). Picking files needs one more setup step; paste a link below for now.</p>
          ) : status.configured ? (
            <Link href="/api/drive/connect" className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#20212A] px-3 py-2.5 text-sm font-semibold text-white hover:bg-[#33343f]">
              Connect Google Drive
            </Link>
          ) : null}
          <div>
            <p className="mb-1.5 text-xs text-[#20212A]/50">{status?.connected ? 'Or paste a Drive link' : 'Or paste a link to a file shared as “Anyone with the link”'}</p>
            <div className="flex gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Link2 className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#20212A]/35" />
                <input
                  type="url"
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void addLink();
                    }
                  }}
                  placeholder="drive.google.com/file/d/…"
                  aria-label="Google Drive link"
                  className="h-9 w-full rounded-xl border border-[#20212A]/10 bg-[#FBFAFD] pl-8 pr-2 text-sm text-[#20212A] outline-none focus:border-[#2684FC]/50 focus:bg-white"
                />
              </div>
              <button type="button" onClick={addLink} disabled={!link.trim() || !!busy} className="h-9 shrink-0 rounded-xl bg-[#F4F2F9] px-3 text-sm font-medium text-[#20212A] hover:bg-[#ECE9F3] disabled:opacity-50">
                {busy === 'link' ? <Loader2 className="size-4 animate-spin" /> : 'Add'}
              </button>
            </div>
          </div>
          {error && <p className="rounded-xl bg-[#FFF4F4] px-2.5 py-2 text-xs text-[#B42318]">{error}</p>}
          <p className="text-[11px] leading-relaxed text-[#20212A]/40">The file stays in your Drive. Poppit reads it only while making your video. Videos up to 2 GB.</p>
        </div>
      )}
    </div>
  );
}
