'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';
import type { Office } from '@/lib/offices';
import type { OfficeScene } from '@/lib/office-scene';
import { AgentOffice } from '@/components/office/agent-office';
import type { AgentStatus } from '@/lib/orchestration/types';

// The campaign's AI agent office, live. Used on the right of the Overview and AI Agent pages.
// Status comes from the campaign's live agent status: the badge counts agents actually working,
// each agent's tag shows a status dot, and the selected agent gets a status popover.

type Props = {
  office?: Office;
  scene: OfficeScene | null;
  /** Optional: make agents selectable (see AgentOffice). */
  selectedId?: string | null;
  onSelectAgent?: (seatId: string) => void;
  /** Agents working right now; null while the status is loading. */
  working?: number | null;
  /** An agent's live status by role id, for the status dots on the tags. */
  statusOf?: (roleId: string) => AgentStatus['status'] | null;
  /** The selected agent's status popover, anchored to its character. */
  renderPopover?: (anchor: () => Element | null, dismissed: boolean, onDismiss: () => void) => ReactNode;
};

export function OfficeCard({ office, scene, selectedId, onSelectAgent, working = null, statusOf, renderPopover }: Props) {
  const agents = scene?.seats.length ?? 0;
  const sceneRef = useRef<HTMLDivElement>(null);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => setDismissed(false), [selectedId]);
  const anchor = () => (selectedId ? sceneRef.current?.querySelector(`[data-seat-id="${CSS.escape(selectedId)}"]`) ?? null : null);

  return (
    <section className="flex h-full flex-col rounded-[28px] bg-white p-3 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04] sm:p-4">
      <div className="flex items-start justify-between gap-4 px-2 pb-3 pt-1 sm:px-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold tracking-tight text-[#20212A]">AI Agent Office</h2>
          <p className="mt-0.5 truncate text-sm text-[#20212A]/50">{office?.name ?? 'No office selected'}</p>
        </div>
        {agents > 0 && working !== null && (
          <span
            className={
              working
                ? 'inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#E9F7EF] px-2.5 py-1 text-xs font-semibold text-[#1F8A4C]'
                : 'inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#20212A]/[0.05] px-2.5 py-1 text-xs font-semibold text-[#20212A]/55'
            }
          >
            <span className="relative flex size-1.5">
              {working > 0 && <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#1F8A4C] opacity-60 motion-reduce:hidden" />}
              <span className={working ? 'relative inline-flex size-1.5 rounded-full bg-[#1F8A4C]' : 'relative inline-flex size-1.5 rounded-full bg-[#20212A]/30'} />
            </span>
            {working ? `${working} agent${working === 1 ? '' : 's'} working` : 'Agents idle'}
          </span>
        )}
      </div>

      {/* 3:2 (the office's own shape) on small screens; on large screens it fills the card's height. */}
      <div ref={sceneRef} className="relative aspect-[3/2] overflow-hidden rounded-[20px] bg-[#F4F2F9] lg:aspect-auto lg:min-h-0 lg:flex-1">
        {scene ? (
          <AgentOffice scene={scene} fit="fill" selectedId={selectedId} onSelect={onSelectAgent} statusOf={statusOf} />
        ) : office ? (
          <div className="relative size-full">
            <Image src={office.src} alt={office.name} fill sizes="(min-width: 1024px) 50vw, 100vw" className="object-cover" />
          </div>
        ) : (
          <div className="flex size-full items-center justify-center text-sm text-[#20212A]/40">
            Pick an office for this campaign to see your agents here.
          </div>
        )}
      </div>
      {scene && selectedId && renderPopover?.(anchor, dismissed, () => setDismissed(true))}
    </section>
  );
}
