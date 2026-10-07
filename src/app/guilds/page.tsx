import { GuildsView } from '@/components/guilds-view';

export const metadata = { title: 'Guilds' };

/**
 * Fully client-driven (session-gated fetches, dashboard state), so this page
 * holds no data-fetching logic of its own — same split as `/collection` and
 * `/duels`. Static shell, dynamic island.
 */
export default function GuildsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Guilds</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-400">
          Band together, pool your collections&apos; power, and talk strategy in guild chat. One
          guild per player.
        </p>
      </header>

      <GuildsView />
    </div>
  );
}
