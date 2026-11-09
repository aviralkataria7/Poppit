import type { Metadata } from 'next';
import Link from 'next/link';
import { X } from 'lucide-react';
import { requireUser } from '@/lib/session';
import { listUserCampaigns } from '@/lib/campaigns';
import { listOffices } from '@/lib/offices';
import { AppShell } from '@/components/app-shell';
import { CreateCampaignWizard } from '@/components/campaign/create-campaign-wizard';

export const metadata: Metadata = { title: 'Create campaign · Poppit' };

// First-time users land here automatically (from /dashboard); existing users
// reach it from the campaign switcher's "Create new campaign".
export default async function NewCampaignPage() {
  const user = await requireUser();
  const [campaigns, offices] = await Promise.all([listUserCampaigns(user.uid), listOffices()]);

  return (
    <AppShell user={user}>
      {campaigns.length > 0 && (
        <div className="mx-auto flex max-w-5xl justify-end px-4 pt-6 sm:px-6">
          <Link href="/dashboard" className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium text-[#20212A]/60 transition hover:bg-white hover:text-[#20212A]">
            <X className="size-4" /> Cancel
          </Link>
        </div>
      )}
      <CreateCampaignWizard offices={offices} />
    </AppShell>
  );
}
