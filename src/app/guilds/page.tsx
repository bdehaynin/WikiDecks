import type { Metadata } from 'next';

import { GuildsView } from '@/components/guilds-view';

export const metadata: Metadata = {
  title: 'Guilds',
  description:
    'Team up with other players, chat with your guild, and climb the guild board together.',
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
        <p className="mt-1 text-sm text-slate-400">
          Team up, share the chat room, and climb the guild board together.
        </p>
      </header>

      <GuildsView />
    </div>
  );
}
