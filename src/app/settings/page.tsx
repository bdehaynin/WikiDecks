import type { Metadata } from 'next';

import { SettingsView } from '@/components/settings-view';

export const metadata: Metadata = {
  title: 'Settings',
  description: 'Your WikiDecks profile, appearance and subscription.',
};

/**
 * Account state renders in the browser (session + live balance), so this
 * page is a static shell around a client component like the other
 * authenticated screens.
 */
export default function SettingsPage() {
  return (
    <div className="space-y-6">
      <header className="mx-auto max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Settings</h1>
      </header>

      <SettingsView />
    </div>
  );
}
