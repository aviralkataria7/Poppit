import 'server-only';
import { listDirectAccounts } from '@/lib/social/store';
import type { PostPlatform } from '@/lib/posts/types';

// The accounts posts can go to: the user's YouTube and Instagram accounts connected in Settings →
// Integrations (lib/social; account id "direct:<platform>"). Used by the composer, validation and
// the Scheduler Agent. No tokens.

export type PostingAccount = { id: string; platform: PostPlatform; label: string };

export async function getPostingAccounts(uid: string): Promise<{ connected: boolean; accounts: PostingAccount[] }> {
  const direct = await listDirectAccounts(uid).catch(() => []);
  const accounts = direct.map((a) => ({ id: a.id, platform: a.platform, label: a.label }));
  return { connected: accounts.length > 0, accounts };
}
