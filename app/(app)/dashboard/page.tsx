import type { Metadata } from 'next';
import Image from 'next/image';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { listOffices } from '@/lib/offices';
import { CampaignIconView } from '@/components/campaign/campaign-icons';

export const metadata: Metadata = { title: 'Overview · Poppit' };

export default async function OverviewPage() {
  const user = await requireUser();
  // Every sign-in / sign-up lands here; users without a campaign create one first.
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');

  const office = (await listOffices()).find((o) => o.id === campaign.officeId);
  const firstName = (user.name ?? user.email ?? 'there').split(/[ @]/)[0];

  return (
    <div key={campaign.id} className="animate-in fade-in slide-in-from-bottom-2 duration-500">
      <section className="overflow-hidden rounded-[28px] bg-white shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04]">
        {office && (
          <div className="relative aspect-[16/7] w-full sm:aspect-[16/5.5]">
            <Image src={office.src} alt={`${office.name} office`} fill priority sizes="(min-width: 1280px) 1100px, 100vw" className="object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#20212A]/75 via-[#20212A]/10 to-transparent" />
            <span className="absolute left-4 top-4 rounded-full bg-white/85 px-3 py-1 text-xs font-medium text-[#20212A] backdrop-blur sm:left-6 sm:top-6">
              🏢 {office.name}
            </span>
            <div className="absolute inset-x-0 bottom-0 flex items-end gap-4 p-5 sm:p-7">
              <CampaignIconView icon={campaign.icon} size={64} className="shadow-[0_12px_24px_-12px_rgba(0,0,0,0.6)] ring-4 ring-white/90" />
              <div className="min-w-0 pb-1">
                <p className="text-sm text-white/75">Welcome back, {firstName} 👋</p>
                <h2 className="truncate text-2xl font-bold tracking-tight text-white sm:text-3xl">{campaign.name}</h2>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
