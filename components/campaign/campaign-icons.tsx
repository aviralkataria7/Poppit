import {
  Camera, Coffee, Gamepad2, Globe, Heart, Lightbulb, Megaphone, Music,
  Palette, Rocket, ShoppingBag, Sparkles, Star, Target, TrendingUp, Zap,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export type CampaignIcon = { type: 'preset'; key: string } | { type: 'upload'; dataUrl: string };

type Preset = { key: string; label: string; Icon: LucideIcon; bg: string; fg: string };

const P = (key: string, label: string, Icon: LucideIcon, bg: string, fg = '#ffffff'): Preset => ({ key, label, Icon, bg, fg });

export const PRESET_ICONS: Preset[] = [
  P('rocket', 'Rocket', Rocket, '#A98BFF'),
  P('megaphone', 'Megaphone', Megaphone, '#FF7777'),
  P('sparkles', 'Sparkles', Sparkles, '#FFCB69', '#20212A'),
  P('target', 'Target', Target, '#20212A'),
  P('trending-up', 'Growth', TrendingUp, '#2EB88A'),
  P('heart', 'Heart', Heart, '#FF6FA8'),
  P('zap', 'Lightning', Zap, '#4D8DFF'),
  P('star', 'Star', Star, '#FFCB69', '#20212A'),
  P('camera', 'Camera', Camera, '#20212A'),
  P('music', 'Music', Music, '#A98BFF'),
  P('coffee', 'Coffee', Coffee, '#B07A4F'),
  P('shopping-bag', 'Shop', ShoppingBag, '#FF7777'),
  P('gamepad', 'Gaming', Gamepad2, '#4D8DFF'),
  P('palette', 'Design', Palette, '#FF6FA8'),
  P('globe', 'Globe', Globe, '#2EB88A'),
  P('lightbulb', 'Idea', Lightbulb, '#FFCB69', '#20212A'),
];

export const PRESET_ICON_KEYS = PRESET_ICONS.map((p) => p.key);

export function CampaignIconView({ icon, size = 48, className }: { icon: CampaignIcon; size?: number; className?: string }) {
  const style = { width: size, height: size, borderRadius: size * 0.28 };
  if (icon.type === 'upload') {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={icon.dataUrl} alt="" style={style} className={cn('shrink-0 object-cover', className)} />;
  }
  const preset = PRESET_ICONS.find((p) => p.key === icon.key) ?? PRESET_ICONS[0];
  const { Icon } = preset;
  return (
    <span style={{ ...style, background: preset.bg, color: preset.fg }} className={cn('flex shrink-0 items-center justify-center', className)}>
      <Icon style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={2.2} />
    </span>
  );
}
