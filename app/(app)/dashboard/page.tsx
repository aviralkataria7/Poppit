import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { listOffices } from '@/lib/offices';
import { getOverview } from '@/lib/overview';
import { getOfficeScene } from '@/lib/office-scene';
import { teamFor } from '@/lib/agent-roles';
import { AgentWorkspace } from '@/components/agents/agent-workspace';
import { CampaignStatusCard, RecentActivityCard, UpcomingPostsCard } from '@/components/overview/overview-cards';

export const metadata: Metadata = { title: 'Overview · Poppit' };

const stagger = (i: number) => ({ animationDelay: `${i * 80}ms`, animationFillMode: 'both' as const });

export default async function OverviewPage({ searchParams }: { searchParams: Promise<{ agent?: string }> }) {
  const user = await requireUser();
  // Every sign-in / sign-up lands here; users without a campaign create one first.
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');

  const [offices, overview, scene, { agent }] = await Promise.all([
    listOffices(),
    getOverview(user.uid, campaign.id),
    getOfficeScene(campaign.officeId),
    searchParams,
  ]);
  const office = offices.find((o) => o.id === campaign.officeId);

  // Same workspace as the AI Agent page, without the roster: the office is on the right, and
  // clicking an agent there swaps these cards for that agent's chat until the user goes back.
  return (
    <AgentWorkspace
      key={campaign.id}
      campaignId={campaign.id}
      agents={teamFor(scene)}
      office={office}
      scene={scene}
      initialAgentId={agent ?? null}
      roster={false}
      closeLabel="Back to overview"
    >
      <div className="animate-in fade-in slide-in-from-bottom-3 duration-500" style={stagger(0)}>
        <CampaignStatusCard campaign={campaign} office={office} overview={overview} />
      </div>
      <div className="animate-in fade-in slide-in-from-bottom-3 duration-500" style={stagger(1)}>
        <UpcomingPostsCard overview={overview} />
      </div>
      <div className="animate-in fade-in slide-in-from-bottom-3 duration-500" style={stagger(2)}>
        <RecentActivityCard overview={overview} />
      </div>
    </AgentWorkspace>
  );
}
