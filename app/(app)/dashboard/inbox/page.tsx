import type { Metadata } from 'next';
import { requireUser } from '@/lib/session';
import { listDirectAccounts } from '@/lib/social/store';
import { InboxView } from '@/components/inbox/inbox-view';

export const metadata: Metadata = { title: 'Inbox · Poppit' };

/** Comments on your YouTube and Instagram posts, and Instagram direct messages. */
export default async function InboxPage() {
  const user = await requireUser();
  const accounts = await listDirectAccounts(user.uid);
  return <InboxView connected={accounts.length > 0} hasInstagram={accounts.some((a) => a.platform === 'instagram')} />;
}
