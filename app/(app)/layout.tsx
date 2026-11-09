import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/session';
import { getActiveCampaign, listUserCampaigns } from '@/lib/campaigns';
import { SidebarProvider } from '@/components/dashboard/sidebar-context';
import { SIDEBAR_COOKIE } from '@/components/dashboard/nav';
import { Sidebar } from '@/components/dashboard/sidebar';
import { DashboardHeader } from '@/components/dashboard/dashboard-header';

// Dashboard chrome: collapsible sidebar + header. Pages still do their own
// auth check (see lib/session.ts); this only loads data for the chrome.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [campaigns, active] = await Promise.all([listUserCampaigns(user.uid), getActiveCampaign(user.uid)]);
  if (!active) redirect('/campaigns/new');

  const expanded = (await cookies()).get(SIDEBAR_COOKIE)?.value === 'expanded'; // icons-only by default
  const summaries = campaigns.map(({ id, name, icon }) => ({ id, name, icon }));

  return (
    <SidebarProvider defaultExpanded={expanded}>
      <div className="flex min-h-dvh bg-[#F4F2F9]">
        <Sidebar campaigns={summaries} activeId={active.id} />
        <div className="flex min-w-0 flex-1 flex-col">
          <DashboardHeader user={{ name: user.name, email: user.email, picture: user.picture }} campaignName={active.name} />
          <main className="flex-1 px-4 pb-10 pt-2 sm:px-6 lg:px-8">{children}</main>
        </div>
      </div>
    </SidebarProvider>
  );
}
