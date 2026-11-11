import { cache } from 'react';
import { resolveOfficeId } from './offices';
import { cookies } from 'next/headers';
import { getAdminDb } from './firebase-admin';
import type { CampaignIcon } from '@/components/campaign/campaign-icons';

// Server-only data access for the `campaigns` Firestore collection.

export type Campaign = {
  id: string;
  ownerId: string;
  name: string;
  icon: CampaignIcon;
  officeId: string;
  createdAt: number;
  /** active (default) → ending (saving files, shutting its computer down) → ended. */
  status: 'active' | 'ending' | 'ended';
};

export const CAMPAIGNS = 'campaigns';
// Remembers which campaign the user is working in.
export const ACTIVE_CAMPAIGN_COOKIE = 'poppit_campaign';

// All of a user's campaigns, oldest first. Sorted in memory so no composite index is needed.
export const listUserCampaigns = cache(async (uid: string): Promise<Campaign[]> => {
  const snap = await getAdminDb().collection(CAMPAIGNS).where('ownerId', '==', uid).get();
  return snap.docs
    .map((doc) => {
      const d = doc.data();
      return {
        id: doc.id,
        ownerId: d.ownerId,
        name: d.name,
        icon: d.icon,
        officeId: resolveOfficeId(d.officeId),
        createdAt: d.createdAt?.toMillis?.() ?? 0,
        status: d.status === 'ending' || d.status === 'ended' ? d.status : 'active',
      };
    })
    .sort((a, b) => a.createdAt - b.createdAt);
});

// The campaign selected in the switcher, falling back to the first one.
export const getActiveCampaign = cache(async (uid: string): Promise<Campaign | null> => {
  const campaigns = await listUserCampaigns(uid);
  if (campaigns.length === 0) return null;
  const activeId = (await cookies()).get(ACTIVE_CAMPAIGN_COOKIE)?.value;
  return campaigns.find((c) => c.id === activeId) ?? campaigns[0];
});

export async function setActiveCampaignCookie(id: string) {
  (await cookies()).set(ACTIVE_CAMPAIGN_COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  });
}
