import { SettingsNav } from '@/components/settings/settings-nav';

/** Settings: tabs above every section. */
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
      <SettingsNav />
      {children}
    </div>
  );
}
