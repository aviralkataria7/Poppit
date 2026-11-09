// The social media team that staffs every AI agent office. Roles are handed out by desk order
// (Desk 1 gets the first role, and so on), so each campaign shows the same team whichever
// office it picked.

export type AgentRole = {
  id: string;
  name: string;
  emoji: string;
  /** Pill colors: accent for text, tint for the background. */
  accent: string;
  tint: string;
};

export const AGENT_ROLES: AgentRole[] = [
  { id: 'research', name: 'Research Agent', emoji: '🔎', accent: '#2F6FDB', tint: '#E8F0FD' },
  { id: 'creator', name: 'Creator Agent', emoji: '🎨', accent: '#C2410C', tint: '#FFEDE3' },
  { id: 'scheduler', name: 'Scheduler Agent', emoji: '📅', accent: '#7C3AED', tint: '#F1EAFE' },
  { id: 'analytics', name: 'Analytics Agent', emoji: '📊', accent: '#0F8A5F', tint: '#E3F6EE' },
  { id: 'copywriter', name: 'Copywriter Agent', emoji: '✍️', accent: '#B45309', tint: '#FEF3DC' },
  { id: 'community', name: 'Community Agent', emoji: '💬', accent: '#DB2777', tint: '#FDE7F1' },
  { id: 'trends', name: 'Trends Agent', emoji: '🔥', accent: '#DC2626', tint: '#FDE8E8' },
  { id: 'publisher', name: 'Publisher Agent', emoji: '🚀', accent: '#0E7490', tint: '#E0F5F9' },
];

export function roleForDesk(index: number): AgentRole {
  return AGENT_ROLES[index % AGENT_ROLES.length];
}
