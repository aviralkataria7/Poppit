'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Clapperboard, Loader2, Play, Plus, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { VideoProject } from '@/lib/video/projects';
import { card } from '@/components/posts/platforms';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

// The Videos page: every video project in the campaign (made in the studio or by the Video Editor
// agent). Open one to edit its scenes and render it again.

export const STATUS: Record<VideoProject['status'], { label: string; className: string }> = {
  draft: { label: 'Not rendered', className: 'bg-[#20212A]/[0.06] text-[#20212A]/60' },
  rendering: { label: 'Rendering…', className: 'bg-[#F3E8FF] text-[#9333EA]' },
  ready: { label: 'Ready', className: 'bg-[#E9F7EF] text-[#1F8A4C]' },
  failed: { label: 'Render failed', className: 'bg-[#FFF4F4] text-[#B42318]' },
};

const when = (ms: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');

export function VideosList({ projects }: { projects: VideoProject[] }) {
  const router = useRouter();
  const [deleting, setDeleting] = useState<VideoProject | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const remove = async (p: VideoProject) => {
    setBusy(p.id);
    setError(null);
    const res = await fetch(`/api/videos/${p.id}`, { method: 'DELETE' }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(null);
    if (!res?.ok) return setError(typeof data?.error === 'string' ? data.error : 'Couldn’t delete it. Please try again.');
    router.refresh();
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-[#20212A]/55">Short videos for Reels and Shorts. Edit any scene and render again; the draft on the Posts page updates.</p>
        <Link href="/dashboard/videos/new" className="ml-auto inline-flex h-11 items-center gap-2 rounded-2xl bg-[#20212A] px-4 text-sm font-semibold text-white shadow-[0_10px_20px_-10px_rgba(32,33,42,0.7)] transition hover:bg-[#33343f]">
          <Plus className="size-4" /> Make a video
        </Link>
      </div>

      {error && (
        <p role="alert" className="rounded-2xl bg-[#FFF4F4] px-4 py-2.5 text-sm text-[#B42318]">
          {error}
        </p>
      )}

      {projects.length === 0 ? (
        <section className={cn(card, 'flex flex-col items-center px-6 py-16 text-center')}>
          <span className="flex size-14 items-center justify-center rounded-2xl bg-[#F3E8FF] text-[#9333EA]">
            <Clapperboard className="size-6" />
          </span>
          <p className="mt-4 font-semibold text-[#20212A]">No videos yet</p>
          <p className="mt-1 max-w-sm text-sm text-[#20212A]/50">Describe the video you want and the Video Editor writes the storyboard. You can also ask the Video Editor in the AI Agent chat.</p>
          <Link href="/dashboard/videos/new" className="mt-6 inline-flex h-11 items-center gap-2 rounded-2xl bg-[#20212A] px-4 text-sm font-semibold text-white">
            <Plus className="size-4" /> Make a video
          </Link>
        </section>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {projects.map((p) => (
            <li key={p.id} className={cn(card, 'group relative overflow-hidden p-2')}>
              <Link href={`/dashboard/videos/${p.id}`} className="relative block aspect-[9/16] w-full overflow-hidden rounded-[18px] bg-[#F4F2F9]">
                {p.posterUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- ImageKit poster
                  <img src={p.posterUrl} alt={p.title} loading="lazy" className="size-full object-cover" />
                ) : (
                  <span className="flex size-full items-center justify-center text-[#9333EA]/40">
                    <Clapperboard className="size-8" />
                  </span>
                )}
                {p.videoUrl && (
                  <span className="absolute bottom-2 right-2 flex size-8 items-center justify-center rounded-full bg-black/55 text-white">
                    <Play className="ml-0.5 size-3.5 fill-current" />
                  </span>
                )}
                <span className={cn('absolute left-2 top-2 rounded-full px-2 py-0.5 text-[11px] font-semibold', STATUS[p.status].className)}>{STATUS[p.status].label}</span>
              </Link>
              <div className="flex items-center gap-1 px-1 pt-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-[#20212A]">{p.title}</p>
                  {/* The date is formatted in the viewer's time zone (may differ from the server's). */}
                  <p className="truncate text-[11px] text-[#20212A]/45" suppressHydrationWarning>
                    {p.storyboard.scenes.length} scenes{p.duration ? ` · ${p.duration.toFixed(0)}s` : ''} · {when(p.updatedAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleting(p)}
                  disabled={p.status === 'rendering' || busy === p.id}
                  aria-label={`Delete ${p.title}`}
                  className="flex size-7 items-center justify-center rounded-lg text-[#20212A]/40 hover:bg-[#FFF4F4] hover:text-[#B42318] disabled:opacity-40"
                >
                  {busy === p.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this video project?"
        description="You won’t be able to edit it any more. The rendered video stays in your Media library and its draft stays on the Posts page."
        confirmLabel="Delete"
        onConfirm={() => {
          if (deleting) void remove(deleting);
          setDeleting(null);
        }}
      />
    </div>
  );
}
