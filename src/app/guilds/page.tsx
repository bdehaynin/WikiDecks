import type { Metadata } from 'next';

import { GuildsView } from '@/components/guilds-view';
import { MY_GUILD_PATH } from '@/lib/api-client';
import { askWithFrameScript } from '@/lib/early-session';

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
        <h1 className="text-2xl font-bold tracking-tight text-ink">Guilds</h1>
      </header>

      {/* The player's guild is on the way while the page's code still loads. */}
      <script dangerouslySetInnerHTML={{ __html: askWithFrameScript(MY_GUILD_PATH) }} />
      <GuildsView />
    </div>
  );
}
