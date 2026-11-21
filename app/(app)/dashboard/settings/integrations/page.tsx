import type { Metadata } from 'next';
import { requireUser } from '@/lib/session';
import { listDirectAccounts } from '@/lib/social/store';
import { DIRECT_PLATFORMS, directConfigured } from '@/lib/social/oauth';
import { DirectAccountsCard } from '@/components/integrations/direct-accounts-card';
import { AiKeysCard } from '@/components/integrations/ai-keys-card';
import { getAiKeyStatus } from '@/lib/integrations/ai-keys';
import { getDriveStatus } from '@/lib/drive/auth';
import { DriveCard } from '@/components/integrations/drive-card';

export const metadata: Metadata = { title: 'Integrations · Poppit' };

const NAMES = { youtube: 'YouTube', instagram: 'Instagram' } as const;

/** Settings → Integrations: connect YouTube and Instagram, Google Drive, and your own Gemini and OpenAI keys. */
export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string; detail?: string }> }) {
  const user = await requireUser();
  const [direct, gemini, openai, drive, q] = await Promise.all([listDirectAccounts(user.uid), getAiKeyStatus(user.uid, 'gemini'), getAiKeyStatus(user.uid, 'openai'), getDriveStatus(user.uid), searchParams]);
  const rows = DIRECT_PLATFORMS.map((p) => {
    const a = direct.find((d) => d.platform === p);
    return { platform: p, configured: directConfigured(p), account: a ? { label: a.label, connectedAt: a.connectedAt } : null };
  });
  const platform = (q.connected ?? q.error ?? '').split('-')[0] as keyof typeof NAMES;
  const name = NAMES[platform] ?? 'The account';
  // An error from an earlier attempt doesn't matter once that platform is connected.
  const connectedNow = rows.some((r) => r.platform === platform && r.account);
  // Google Drive's own result, shown on its card.
  const isDrive = platform === ('drive' as string);
  const driveNotice = !isDrive
    ? null
    : q.connected
      ? { ok: true, text: 'Google Drive is connected. Use “From Google Drive” in the chat, Make a video and the Video Studio.' }
      : q.error && !drive.connected
        ? { ok: false, text: q.error.endsWith('denied') ? 'Google Drive wasn’t connected: permission was not given.' : q.error.endsWith('expired') ? 'That sign-in took too long or came from another browser. Please try again.' : q.error.endsWith('not-configured') ? 'Google Drive isn’t set up on the server yet.' : `Google Drive couldn’t be connected${q.detail ? `: ${q.detail}` : '.'}` }
        : null;
  const notice = isDrive
    ? null
    : q.connected
    ? { ok: true, text: `${name} is connected. Posts to it publish through ${name} directly.` }
    : q.error && !connectedNow
      ? {
          ok: false,
          text: q.error.endsWith('denied')
            ? `${name} wasn’t connected: permission was not given.`
            : q.error.endsWith('expired')
              ? 'That sign-in took too long or came from another browser. Please try again.'
              : q.error.endsWith('not-configured')
                ? `${name} isn’t set up on the server yet (its app keys are missing).`
                : `${name} couldn’t be connected${q.detail ? `: ${q.detail}` : '.'}`,
        }
      : null;

  return (
    <div className="space-y-6">
      <DirectAccountsCard rows={rows} notice={notice} />
      <DriveCard status={drive} notice={driveNotice} />
      <AiKeysCard connections={{ gemini, openai }} />
    </div>
  );
}
