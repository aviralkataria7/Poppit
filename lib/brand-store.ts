import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import { BRAND_FIELDS, isBrandCategory, type Brand } from './brand';

// Server-side storage of a campaign's brand profile (campaigns/{id}.brand).

export async function getCampaignBrand(campaignId: string | null | undefined): Promise<Brand | null> {
  if (!campaignId) return null;
  const doc = await getAdminDb().collection('campaigns').doc(campaignId).get();
  const brand = doc.get('brand');
  return brand && typeof brand === 'object' ? (brand as Brand) : null;
}

/** Saves the brand (only known fields, trimmed to their limits). Owner only. */
export async function saveCampaignBrand(uid: string, campaignId: string, input: Record<string, unknown>): Promise<Brand | null> {
  const ref = getAdminDb().collection('campaigns').doc(campaignId);
  const doc = await ref.get();
  if (!doc.exists || doc.get('ownerId') !== uid) return null;
  const brand: Brand = {};
  for (const f of BRAND_FIELDS) {
    const v = input[f.key];
    if (typeof v === 'string' && v.trim()) brand[f.key] = v.trim().slice(0, f.max);
  }
  if (isBrandCategory(input.category)) brand.category = input.category;
  if (typeof input.website === 'string' && /^https?:\/\/[^\s]{3,300}$/i.test(input.website.trim())) brand.website = input.website.trim();
  if (typeof input.logoUrl === 'string' && /^https:\/\/[^\s]{3,800}$/i.test(input.logoUrl.trim())) brand.logoUrl = input.logoUrl.trim();
  if (typeof input.colors === 'string') {
    const colors = input.colors.split(',').map((c) => c.trim().toUpperCase()).filter((c) => /^#[0-9A-F]{6}$/.test(c)).slice(0, 6);
    if (colors.length) brand.colors = colors.join(', ');
  }
  await ref.update({ brand, brandUpdatedAt: Timestamp.now() });
  return brand;
}
