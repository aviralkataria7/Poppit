import type { OfficeScene } from './office-scene';

// The social media team that staffs every AI agent office. Roles are handed out by desk order
// (Desk 1 gets the first role, and so on), so each campaign shows the same team whichever
// office it picked.

export type AgentRole = {
  id: string;
  name: string;
  emoji: string;
  /** One line on what the agent does. */
  tagline: string;
  /** First chat message from the agent. */
  greeting: string;
  /** Starter prompts shown in an empty chat. */
  suggestions: string[];
  /** Pill colors: accent for text, tint for the background. */
  accent: string;
  tint: string;
};

export const AGENT_ROLES: AgentRole[] = [
  {
    id: 'research', name: 'Research Agent', emoji: '🔎', accent: '#2F6FDB', tint: '#E8F0FD',
    tagline: 'Finds trends, audiences and competitor insights',
    greeting: "Hi! I dig into your audience, competitors and what's trending. What should I research?",
    suggestions: ['What are you working on?', 'How do you size up competitors?', 'What makes a good audience persona?'],
  },
  {
    id: 'creator', name: 'Creator Agent', emoji: '🎨', accent: '#C2410C', tint: '#FFEDE3',
    tagline: 'Drafts posts, captions and visuals',
    greeting: 'Hey! I turn ideas into ready-to-post content. What are we making today?',
    suggestions: ['What are you working on?', 'What makes a hook stop the scroll?', 'How do you adapt a post per platform?'],
  },
  {
    id: 'scheduler', name: 'Scheduler Agent', emoji: '📅', accent: '#7C3AED', tint: '#F1EAFE',
    tagline: 'Plans and schedules posts at the best times',
    greeting: "Hello! I schedule and publish your posts on your connected accounts, at the times your audience is most active. What's coming up?",
    suggestions: ['What are you working on?', 'When is the best time to post on Instagram?', 'How often should I post?'],
  },
  {
    id: 'analytics', name: 'Analytics Agent', emoji: '📊', accent: '#0F8A5F', tint: '#E3F6EE',
    tagline: 'Tracks performance and spots what works',
    greeting: "Hi there! I track how your posts perform and tell you what's working. What would you like to know?",
    suggestions: ['What are you working on?', 'Which metrics matter most for growth?', 'How do I calculate engagement rate?'],
  },
  {
    id: 'video', name: 'Video Editor', emoji: '🎬', accent: '#9333EA', tint: '#F3E8FF',
    tagline: 'Makes short launch videos for Reels and Shorts',
    greeting: 'Hey! I turn your product and brand into a short, punchy video for Reels and Shorts. What should we show off?',
    suggestions: ['Make a 20-second launch video', 'Turn our latest post into a Reel', 'What makes a video hook work?'],
  },
  {
    id: 'copywriter', name: 'Copywriter Agent', emoji: '✍️', accent: '#B45309', tint: '#FEF3DC',
    tagline: 'Writes hooks, captions and calls to action',
    greeting: 'Hi! I write words that stop the scroll. What do you need written?',
    suggestions: ['Write 5 hooks for a product post', 'Make this caption punchier', 'Write a CTA for a giveaway'],
  },
  {
    id: 'community', name: 'Community Agent', emoji: '💬', accent: '#DB2777', tint: '#FDE7F1',
    tagline: 'Replies to comments and DMs in your voice',
    greeting: 'Hey! I keep your community engaged and answer comments and DMs. How should I help?',
    suggestions: ['Draft replies to recent comments', 'How should I handle a negative review?', 'Ideas to boost engagement'],
  },
  {
    id: 'trends', name: 'Trends Agent', emoji: '🔥', accent: '#DC2626', tint: '#FDE8E8',
    tagline: 'Spots viral formats and sounds early',
    greeting: "Hi! I watch for viral formats, sounds and hashtags before they peak. Want today's picks?",
    suggestions: ['What formats are going viral?', 'Trending sounds for Reels this week', 'Best hashtags for my niche'],
  },
  {
    id: 'publisher', name: 'Publisher Agent', emoji: '🚀', accent: '#0E7490', tint: '#E0F5F9',
    tagline: 'Publishes posts across your connected accounts',
    greeting: "Hello! I publish your approved posts across every connected account. What's ready to go out?",
    suggestions: ['What is queued to publish today?', 'Cross-post my latest post', 'Pause publishing this weekend'],
  },
];

/**
 * The Master Agent leads the team: it plans the user's requests and assigns tasks to the
 * specialists. It has no desk in the office, so it is not in AGENT_ROLES.
 */
export const MASTER_ROLE: AgentRole = {
  id: 'master', name: 'Master Agent', emoji: '🧭', accent: '#E0483E', tint: '#FFECEA',
  tagline: 'Plans the work and coordinates your team',
  greeting: "Hi! I lead your AI team. Tell me what you need. I'll plan it, hand tasks to the right agents, keep track of progress and bring you the results.",
  suggestions: ['Plan a product launch week on Instagram', 'Create a month of Reels and Shorts ideas', 'Find out why my engagement dropped and fix it'],
};

/** The Master Agent as shown in the UI (no office seat, emoji avatar). */
export const MASTER_AGENT: WorkspaceAgent = { id: MASTER_ROLE.id, role: MASTER_ROLE, avatar: null };

/** A desk with no agent yet (offices can have more desks than the team has roles). */
export const TBD_ROLE: AgentRole = {
  id: 'tbd',
  name: 'TBD',
  emoji: '⏳',
  tagline: 'A new teammate is coming',
  greeting: '',
  suggestions: [],
  accent: '#8C8C99',
  tint: '#EEEEF2',
};

/** The four specialists who sit at desks (Research, Creator, Scheduler, Analytics). */
const DESK_TEAM = ['research', 'creator', 'scheduler', 'analytics', 'video'];

/** Desk 1 gets the first specialist, and so on; desks beyond the team are "TBD". */
export function roleForDesk(index: number): AgentRole {
  const id = DESK_TEAM[index];
  return (id && AGENT_ROLES.find((r) => r.id === id)) || TBD_ROLE;
}

/** An agent as shown in the UI: its seat in the office plus its role on the team. */
export type WorkspaceAgent = {
  /** Seat id in the office scene (or the role id when the office has no scene). */
  id: string;
  role: AgentRole;
  /** First animation frame of the agent's character, if the office has one. */
  avatar: string | null;
};

// Without an office scene the team is still the first four roles, shown with emoji avatars.
const FALLBACK_TEAM_SIZE = 4;

/** The campaign's AI team: one agent per office seat, or a default team if there is no scene. */
export function teamFor(scene: OfficeScene | null): WorkspaceAgent[] {
  return scene
    ? scene.seats.filter((seat) => !seat.vacant).map((seat) => ({ id: seat.id, role: seat.role, avatar: seat.character.frames[0] }))
    : AGENT_ROLES.slice(0, FALLBACK_TEAM_SIZE).map((role) => ({ id: role.id, role, avatar: null }));
}
