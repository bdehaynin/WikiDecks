import type { Metadata } from 'next';

import { GuildsView } from '@/components/guilds-view';

export const metadata: Metadata = {
  title: 'Guilds',
  description: 'Create or join a guild on WikiDecks.',
};

/**
 * Membership, chat and scores are session-dependent and refresh after every
 * action, so - like the collection screen - this page renders a client
 * component inside a static shell rather than fetching on the server.
 */
export default function GuildsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Guilds</h1>
      </header>

      <GuildsView />
    </div>
  );
}
