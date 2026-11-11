import type { Metadata } from 'next';
import { requireUser } from '@/lib/session';
import { getActiveCampaign, listUserCampaigns } from '@/lib/campaigns';
import { listOffices } from '@/lib/offices';
import { CampaignsSettings } from '@/components/settings/campaigns-settings';

export const metadata: Metadata = { title: 'Campaigns · Poppit' };

export default async function CampaignsSettingsPage() {
  const user = await requireUser();
  const [campaigns, active, offices] = await Promise.all([listUserCampaigns(user.uid), getActiveCampaign(user.uid), listOffices()]);
  return (
    <CampaignsSettings
      campaigns={campaigns.map(({ id, name, icon, officeId, createdAt, status }) => ({ id, name, icon, officeId, createdAt, status }))}
      activeId={active?.id ?? null}
      offices={offices.map(({ id, name }) => ({ id, name }))}
    />
  );
}
