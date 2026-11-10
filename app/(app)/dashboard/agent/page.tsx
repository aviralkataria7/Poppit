import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { listOffices } from '@/lib/offices';
import { getOfficeScene } from '@/lib/office-scene';
import { teamFor } from '@/lib/agent-roles';
import { AgentWorkspace } from '@/components/agents/agent-workspace';

export const metadata: Metadata = { title: 'AI Agent · Poppit' };

export default async function AgentPage({ searchParams }: { searchParams: Promise<{ agent?: string }> }) {
  const user = await requireUser();
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');

  const [offices, scene, { agent }] = await Promise.all([listOffices(), getOfficeScene(campaign.officeId), searchParams]);
  const office = offices.find((o) => o.id === campaign.officeId);

  return <AgentWorkspace key={campaign.id}
      campaignId={campaign.id} agents={teamFor(scene)} office={office} scene={scene} initialAgentId={agent ?? null} />;
}
