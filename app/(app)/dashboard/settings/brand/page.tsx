import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign } from '@/lib/campaigns';
import { getCampaignBrand } from '@/lib/brand-store';
import { BrandForm } from '@/components/settings/brand-form';

export const metadata: Metadata = { title: 'Brand · Poppit' };

/** The open campaign's brand profile, which every agent follows. */
export default async function BrandPage() {
  const user = await requireUser();
  const campaign = await getActiveCampaign(user.uid);
  if (!campaign) redirect('/campaigns/new');
  const brand = await getCampaignBrand(campaign.id);
  return <BrandForm key={campaign.id} campaignId={campaign.id} campaignName={campaign.name} initial={brand ?? {}} />;
}
