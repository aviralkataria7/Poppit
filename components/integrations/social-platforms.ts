import { AtSign, Instagram, Youtube, type LucideIcon } from 'lucide-react';

// How each social platform looks in Accounts, Integrations and the Inbox.

export type SocialMeta = { label: string; Icon: LucideIcon; color: string; tint: string };

export const SOCIAL_META: Record<string, SocialMeta> = {
  instagram: { label: 'Instagram', Icon: Instagram, color: '#E1306C', tint: '#FFE9F1' },
  youtube: { label: 'YouTube', Icon: Youtube, color: '#FF0033', tint: '#FFE8EC' },
};

export const socialMeta = (platform: string): SocialMeta =>
  SOCIAL_META[platform] ?? { label: platform.charAt(0).toUpperCase() + platform.slice(1), Icon: AtSign, color: '#7C5CFF', tint: '#EFEAFF' };
