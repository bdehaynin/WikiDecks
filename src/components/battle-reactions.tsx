'use client';

import { useState } from 'react';

import { cn } from '@/lib/cn';
import { PARTY_REACTIONS } from '@/lib/wiki-battle';

/** What a player thinks of the answer or the turn, beside their name. */
export function Reaction({ of }: { of: number | undefined }) {
  const reaction = of === undefined ? undefined : PARTY_REACTIONS[of];
  if (!reaction) return null;
  return (
    <span role="img" aria-label={reaction[1]} className="animate-fade-in shrink-0 text-xl">
      {reaction[0]}
    </span>
  );
}

/** One tap to laugh or sigh together. */
export function Reactions({
  sent,
  userId,
  counted = true,
  onReact,
}: {
  sent: Record<string, number>;
  userId: string;
  /** Off between two players, where a count would only ever say 1. */
  counted?: boolean;
  onReact: (reaction: number) => void;
}) {
  const [tapped, setTapped] = useState<number | null>(null);
  const mine = tapped ?? sent[userId];
  const everyone = Object.values(mine === undefined ? sent : { ...sent, [userId]: mine });
  return (
    <div role="group" aria-label="React" className="flex flex-wrap gap-2">
      {PARTY_REACTIONS.map(([emoji, name], i) => {
        const count = counted ? everyone.filter((one) => one === i).length : 0;
        return (
          <button
            key={name}
            type="button"
            aria-pressed={mine === i}
            aria-label={count > 0 ? `${name}, ${count}` : name}
            className={cn(
              'flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-2.5 text-xl ring-1 transition-colors',
              mine === i
                ? 'bg-blue-500/15 ring-blue-500/50'
                : 'bg-surface-sunken ring-surface-border hover:bg-surface-raised',
            )}
            onClick={() => {
              if (mine === i) return;
              setTapped(i);
              onReact(i);
            }}
          >
            <span aria-hidden>{emoji}</span>
            {count > 0 ? (
              <span aria-hidden className="font-mono text-sm text-ink-body">
                {count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
