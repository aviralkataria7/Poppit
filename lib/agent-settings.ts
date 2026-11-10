// Per-agent preferences set in the Settings tab. Shared by the chat UI and the server, which
// turns them into instructions for the AI agent.

export const AUTONOMY_LEVELS = ['ask', 'draft', 'auto'] as const;
export const TONES = ['Friendly', 'Professional', 'Playful', 'Bold'] as const;

export type AgentSettings = {
  autonomy: (typeof AUTONOMY_LEVELS)[number];
  tone: (typeof TONES)[number];
  notify: boolean;
  emojis: boolean;
};

export const DEFAULT_SETTINGS: AgentSettings = { autonomy: 'ask', tone: 'Friendly', notify: true, emojis: true };
