import { Instagram, Sparkles, Youtube, type LucideIcon } from 'lucide-react';
import type { PostPlatform } from '@/lib/posts/types';

// How each platform looks in the Posts pages (icon, colors, name).

export const PLATFORM_META: Record<PostPlatform, { label: string; Icon: LucideIcon; color: string; tint: string }> = {
  instagram: { label: 'Instagram', Icon: Instagram, color: '#E1306C', tint: '#FFE9F1' },
  youtube: { label: 'YouTube', Icon: Youtube, color: '#FF0033', tint: '#FFE8EC' },
};

/** Any platform name (AI drafts may name others), with a neutral fallback. */
export function platformMeta(platform: string) {
  return (PLATFORM_META as Record<string, (typeof PLATFORM_META)[PostPlatform]>)[platform] ?? { label: platform.charAt(0).toUpperCase() + platform.slice(1), Icon: Sparkles, color: '#7C5CFF', tint: '#EFEAFF' };
}

export const card = 'rounded-[28px] bg-white shadow-[0_10px_40px_-20px_rgba(32,33,42,0.25)] ring-1 ring-[#20212A]/[0.04]';
export const POSTS_ACCENT = '#E89B00';
