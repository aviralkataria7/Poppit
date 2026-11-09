'use server';

import { getCurrentUser } from '@/lib/session';
import { listUserCampaigns, setActiveCampaignCookie } from '@/lib/campaigns';

// Switch the campaign shown across the dashboard (only to one the user owns).
export async function switchCampaign(campaignId: string): Promise<{ ok: boolean }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false };
  const owns = (await listUserCampaigns(user.uid)).some((c) => c.id === campaignId);
  if (!owns) return { ok: false };
  await setActiveCampaignCookie(campaignId);
  return { ok: true };
}
