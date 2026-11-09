import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { listOffices } from '@/lib/offices';
import { getOverview } from '@/lib/overview';
import { getOfficeScene } from '@/lib/office-scene';
import { OfficeCard } from '@/components/overview/office-card';
import { CampaignStatusCard, RecentActivityCard, UpcomingPostsCard } from '@/components/overview/overview-cards';

export const metadata: Metadata = { title: 'Overview · Poppit' };

const stagger = (i: number) => ({ animationDelay: `${i * 80}ms`, animationFillMode: 'both' as const });

export default async function OverviewPage() {
  const user = await requireUser();
  // Every sign-in / sign-up lands here; users without a campaign create one first.
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');

  const [offices, overview, scene] = await Promise.all([
    listOffices(),
    getOverview(campaign.id),
    getOfficeScene(campaign.officeId),
  ]);
  const office = offices.find((o) => o.id === campaign.officeId);

  return (
    <div key={campaign.id} className="grid gap-6 lg:grid-cols-2">
      {/* Left half: campaign status, upcoming posts, recent activity */}
      <div className="flex min-w-0 flex-col gap-6">
        <div className="animate-in fade-in slide-in-from-bottom-3 duration-500" style={stagger(0)}>
          <CampaignStatusCard campaign={campaign} office={office} overview={overview} />
        </div>
        <div className="animate-in fade-in slide-in-from-bottom-3 duration-500" style={stagger(1)}>
          <UpcomingPostsCard overview={overview} />
        </div>
        <div className="animate-in fade-in slide-in-from-bottom-3 duration-500" style={stagger(2)}>
          <RecentActivityCard overview={overview} />
        </div>
      </div>

      {/* Right half: the campaign's AI agent office. Sticky so it stays in view while scrolling. */}
      <div className="min-w-0 animate-in fade-in slide-in-from-bottom-3 duration-500 lg:sticky lg:top-6 lg:self-start" style={stagger(1)}>
        <OfficeCard office={office} scene={scene} />
      </div>
    </div>
  );
}
