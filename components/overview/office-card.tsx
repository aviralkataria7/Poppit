import Image from 'next/image';
import type { Office } from '@/lib/offices';
import type { OfficeScene } from '@/lib/office-scene';
import { AgentOffice } from '@/components/office/agent-office';

// Right half of the Overview page: the campaign's AI agent office, live.

export function OfficeCard({ office, scene }: { office?: Office; scene: OfficeScene | null }) {
  const agents = scene?.seats.length ?? 0;

  return (
    <section className="rounded-[28px] bg-white p-3 shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04] sm:p-4">
      <div className="flex items-start justify-between gap-4 px-2 pb-3 pt-1 sm:px-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold tracking-tight text-[#20212A]">AI Agent Office</h2>
          <p className="mt-0.5 truncate text-sm text-[#20212A]/50">{office?.name ?? 'No office selected'}</p>
        </div>
        {agents > 0 && (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#E9F7EF] px-2.5 py-1 text-xs font-semibold text-[#1F8A4C]">
            <span className="relative flex size-1.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-[#1F8A4C] opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex size-1.5 rounded-full bg-[#1F8A4C]" />
            </span>
            {agents} agent{agents === 1 ? '' : 's'} working
          </span>
        )}
      </div>

      <div className="overflow-hidden rounded-[20px] bg-[#F4F2F9]">
        {scene ? (
          <AgentOffice scene={scene} />
        ) : office ? (
          <div className="relative aspect-[3/2] w-full">
            <Image src={office.src} alt={office.name} fill sizes="(min-width: 1024px) 50vw, 100vw" className="object-cover" />
          </div>
        ) : (
          <div className="flex aspect-[3/2] w-full items-center justify-center text-sm text-[#20212A]/40">
            Pick an office for this campaign to see your agents here.
          </div>
        )}
      </div>
    </section>
  );
}
