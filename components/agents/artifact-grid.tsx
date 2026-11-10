'use client';

import { FileText, Link2, Database, Type } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Artifact } from '@/lib/orchestration/types';

// Previews of what agents produced: image thumbnails, and file/link chips that open the permanent
// URL in a new tab. Used in the task board, the status popovers and the results view.

const ICON = { file: FileText, link: Link2, data: Database, text: Type, image: FileText } as const;

export function ArtifactGrid({ artifacts, compact = false, className }: { artifacts: Artifact[]; compact?: boolean; className?: string }) {
  if (artifacts.length === 0) return null;
  const images = artifacts.filter((a) => a.type === 'image' && a.url);
  const others = artifacts.filter((a) => !(a.type === 'image' && a.url));

  return (
    <div className={cn('space-y-2', className)}>
      {images.length > 0 && (
        <div className={cn('grid gap-1.5', compact ? 'grid-cols-4' : 'grid-cols-3 sm:grid-cols-4')}>
          {images.map((a) => (
            <a
              key={a.id}
              href={a.url!}
              target="_blank"
              rel="noreferrer"
              title={a.name}
              className="group relative block aspect-square overflow-hidden rounded-lg bg-[#F4F2F9] ring-1 ring-[#20212A]/[0.06]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- ImageKit URLs, resized by ImageKit */}
              <img
                src={a.url!.includes('ik.imagekit.io') ? `${a.url}?tr=w-${compact ? 160 : 320}` : a.url!}
                alt={a.name}
                loading="lazy"
                className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
            </a>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {others.map((a) => {
            const Icon = ICON[a.type] ?? FileText;
            const body = (
              <>
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{a.name}</span>
              </>
            );
            return (
              <li key={a.id} className="max-w-full">
                {a.url ? (
                  <a
                    href={a.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex max-w-[220px] items-center gap-1.5 rounded-lg bg-white px-2 py-1 text-xs font-medium text-[#20212A]/75 ring-1 ring-[#20212A]/10 transition hover:text-[var(--accent)] hover:ring-[var(--accent)]"
                  >
                    {body}
                  </a>
                ) : (
                  <span className="inline-flex max-w-[220px] items-center gap-1.5 rounded-lg bg-[#FAF9FD] px-2 py-1 text-xs text-[#20212A]/60 ring-1 ring-[#20212A]/[0.06]" title={a.sandboxPath ?? undefined}>
                    {body}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
