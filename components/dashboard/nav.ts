import { Bot, CalendarDays, ChartColumn, Clapperboard, FilePen, Images, Inbox, LayoutGrid, Settings, Users, type LucideIcon } from 'lucide-react';

// Shared by the server layout and the client sidebar (must not live in a 'use client' file).
export const SIDEBAR_COOKIE = 'poppit_sidebar';

export type NavItem = {
  key: string;
  label: string;
  href: string;
  description: string;
  Icon: LucideIcon;
  color: string; // icon / active fill
  tint: string; // soft tile background
};

export const MAIN_NAV: NavItem[] = [
  { key: 'overview', label: 'Overview', href: '/dashboard', description: 'Everything happening in your campaign', Icon: LayoutGrid, color: '#7C5CFF', tint: '#EFEAFF' },
  { key: 'agent', label: 'AI Agent', href: '/dashboard/agent', description: 'Brief your AI agents and review their work', Icon: Bot, color: '#FF5C5C', tint: '#FFECEC' },
  { key: 'posts', label: 'Posts', href: '/dashboard/posts', description: 'Draft, edit and organize your posts', Icon: FilePen, color: '#E89B00', tint: '#FFF4D9' },
  { key: 'videos', label: 'Videos', href: '/dashboard/videos', description: 'Make and edit short videos for Reels and Shorts', Icon: Clapperboard, color: '#9333EA', tint: '#F3E8FF' },
  { key: 'media', label: 'Media', href: '/dashboard/media', description: 'Every image and video in your campaign', Icon: Images, color: '#0EA5A4', tint: '#DFF6F5' },
  { key: 'calendar', label: 'Calendar', href: '/dashboard/calendar', description: 'Plan and schedule what goes out when', Icon: CalendarDays, color: '#2E8FE6', tint: '#E5F3FF' },
  { key: 'analytics', label: 'Analytics', href: '/dashboard/analytics', description: 'See how your posts are performing', Icon: ChartColumn, color: '#E2559C', tint: '#FFE9F4' },
  { key: 'inbox', label: 'Inbox', href: '/dashboard/inbox', description: 'Comments and messages from your followers', Icon: Inbox, color: '#F97316', tint: '#FFEDD5' },
  { key: 'accounts', label: 'Accounts', href: '/dashboard/accounts', description: 'Connect and manage your social accounts', Icon: Users, color: '#1FA97A', tint: '#E2F7EE' },
];

export const SETTINGS_NAV: NavItem = {
  key: 'settings', label: 'Settings', href: '/dashboard/settings', description: 'Campaign, team and account preferences', Icon: Settings, color: '#20212A', tint: '#EEEEF2',
};

export const ALL_NAV = [...MAIN_NAV, SETTINGS_NAV];

export function navForPath(pathname: string): NavItem {
  return [...ALL_NAV].sort((a, b) => b.href.length - a.href.length).find((n) => pathname === n.href || pathname.startsWith(n.href + '/')) ?? MAIN_NAV[0];
}
