'use server';

import { redirect } from 'next/navigation';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { getCurrentUser } from '@/lib/session';
import { CAMPAIGNS, listUserCampaigns, setActiveCampaignCookie } from '@/lib/campaigns';
import { listOffices } from '@/lib/offices';
import { PRESET_ICON_KEYS, type CampaignIcon } from '@/components/campaign/campaign-icons';

const DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const MAX_ICON_CHARS = 200_000; // ~150 KB image; the client resizes uploads to 256×256.
const MAX_CAMPAIGNS = 20;

export type CreateCampaignInput = { name: string; icon: CampaignIcon; officeId: string };

export async function createCampaign(input: CreateCampaignInput): Promise<{ error: string }> {
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in');

  const name = String(input?.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 60) return { error: 'Campaign name must be 2–60 characters.' };

  const icon = input?.icon;
  let savedIcon: CampaignIcon;
  if (icon?.type === 'preset' && PRESET_ICON_KEYS.includes(icon.key)) {
    savedIcon = { type: 'preset', key: icon.key };
  } else if (icon?.type === 'upload' && typeof icon.dataUrl === 'string' && icon.dataUrl.length <= MAX_ICON_CHARS && DATA_URL.test(icon.dataUrl)) {
    savedIcon = { type: 'upload', dataUrl: icon.dataUrl };
  } else {
    return { error: 'Please choose a valid icon.' };
  }

  const offices = await listOffices();
  if (!offices.some((o) => o.id === input?.officeId)) return { error: 'Please choose an office.' };

  if ((await listUserCampaigns(user.uid)).length >= MAX_CAMPAIGNS) {
    return { error: `You can have up to ${MAX_CAMPAIGNS} campaigns.` };
  }

  const ref = await getAdminDb().collection(CAMPAIGNS).add({
    ownerId: user.uid,
    name,
    icon: savedIcon,
    officeId: input.officeId,
    status: 'active',
    // The shared agent computer (E2B sandbox) is created when an agent first needs it.
    sandbox: { id: null, state: 'none', lock: null },
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // Open the dashboard on the campaign that was just created.
  await setActiveCampaignCookie(ref.id);
  redirect('/dashboard');
}
