'use client';

/**
 * components/trade-matches.tsx
 * ---------------------------------------------------------------------------
 * Under the offers on the Trades page: friends who have a card on the player's
 * wishlist, or want one of the player's cards. A tap starts the offer.
 */

import { ChevronRight, Users } from 'lucide-react';

import type { TradeMatch } from '@/lib/api-client';

import { UserAvatar } from './user-avatar';

function Cards({ count, title }: { count: number; title: string }) {
  return (
    <>
      <span className="font-medium text-ink-body">{title}</span>
      {count > 1 ? ` and ${count - 1} more` : null}
    </>
  );
}

export function TradeMatches({
  matches,
  onPick,
}: {
  matches: readonly TradeMatch[];
  onPick: (match: TradeMatch) => void;
}) {
  if (matches.length === 0) return null;
  return (
    <section className="panel space-y-2 p-4" aria-labelledby="trade-matches">
      <h2 id="trade-matches" className="flex items-center gap-2 text-sm font-semibold text-ink">
        <Users className="h-4 w-4 text-ink-accent" aria-hidden />
        Friends to trade with
      </h2>
      <ul className="-mx-2">
        {matches.map((match) => (
          <li key={match.userId}>
            <button
              type="button"
              onClick={() => onPick(match)}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-surface-sunken"
            >
              <UserAvatar
                username={match.username}
                src={match.avatar}
                avatarCard={match.avatarCard}
                size={36}
              />
              <span className="min-w-0 flex-1 text-xs text-ink-muted">
                <span translate="no" className="block truncate text-sm font-medium text-ink">
                  {match.username}
                </span>
                {match.theyHave ? (
                  <span className="block">
                    Has <Cards {...match.theyHave} /> from your wishlist
                  </span>
                ) : null}
                {match.theyWant ? (
                  <span className="block">
                    Wants your <Cards {...match.theyWant} />
                  </span>
                ) : null}
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
