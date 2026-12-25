'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Flame, RotateCcw, Sparkles, Swords } from 'lucide-react';

import { BattleCardFace } from '@/components/wiki-battle-shared';
import { useToast } from '@/components/toast-provider';
import { battleHighlights, rematchTarget } from '@/lib/battle-highlights';
import { battleRequest } from '@/lib/wiki-battle-client';
import type { BattleView } from '@/lib/wiki-battle';

/**
 * The finished battle's best moments: the card that decided it, then each
 * side's biggest hit and longest run of right answers.
 */
export function BattleHighlightsPanel({ view, userId }: { view: BattleView; userId: string }) {
  const highlights = battleHighlights(
    view.history,
    view.players.map((p) => p.id),
    view.winnerId,
    view.reason,
  );
  const decisive =
    highlights.decisiveTurnIndex !== null ? view.history[highlights.decisiveTurnIndex] : null;
  const name = (id: string) =>
    id === userId ? 'You' : (view.players.find((p) => p.id === id)?.username ?? 'Your opponent');
  const anything = decisive || highlights.players.some((p) => p.biggestHit || p.bestStreak > 0);
  if (!anything) return null;
  return (
    <section className="panel space-y-4 p-5 text-left" aria-labelledby="battle-highlights">
      <h2 id="battle-highlights" className="flex items-center gap-2 font-semibold text-ink">
        <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-300" aria-hidden />
        Highlights
      </h2>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,11rem)_1fr]">
        {decisive ? (
          <figure className="mx-auto w-full max-w-[11rem] motion-safe:animate-reveal-card">
            <BattleCardFace card={decisive.card} selected />
            <figcaption className="mt-2 text-center text-xs text-ink-muted">
              <span className="font-semibold text-ink">Decisive card</span>
              <br />
              {name(decisive.attackerId)} · −{decisive.damage.toLocaleString('en-US')} HP
            </figcaption>
          </figure>
        ) : null}
        <ul className={`grid gap-3 ${decisive ? '' : 'sm:col-span-2'} sm:grid-cols-2`}>
          {highlights.players.map((p) => (
            <li key={p.playerId} className="space-y-2 rounded-xl bg-surface-sunken p-4">
              <p className="font-semibold text-ink">{name(p.playerId)}</p>
              <p className="flex items-start gap-2 text-sm text-ink-secondary">
                <Swords
                  className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-300"
                  aria-hidden
                />
                {p.biggestHit ? (
                  <span>
                    Biggest hit: <strong className="text-ink">{p.biggestHit.cardTitle}</strong>,{' '}
                    {p.biggestHit.damage.toLocaleString('en-US')} HP
                  </span>
                ) : (
                  <span>All attacks were blocked</span>
                )}
              </p>
              <p className="flex items-start gap-2 text-sm text-ink-secondary">
                <Flame
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300"
                  aria-hidden
                />
                {p.bestStreak > 0 ? (
                  <span>
                    Best streak:{' '}
                    <strong className="text-ink">
                      {p.bestStreak === 1
                        ? '1 right answer'
                        : `${p.bestStreak} right answers in a row`}
                    </strong>
                  </span>
                ) : (
                  <span>No right answers this time</span>
                )}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * Plays the same opponent again: a new challenge to a player (it uses one
 * daily challenge, as usual), or a new quick match when the opponent was a
 * game-run bot.
 */
export function RematchButton({
  opponent,
}: {
  opponent: { id: string; username: string; isBot?: boolean };
}) {
  const router = useRouter();
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);
  const target = rematchTarget(opponent);
  async function rematch() {
    if (busy) return;
    setBusy(true);
    try {
      const result =
        target.kind === 'quick'
          ? await battleRequest<{ id: string }>('/api/battles/quick', {}, 'POST')
          : await battleRequest<{ id: string }>(
              '/api/battles',
              { opponentId: target.opponentId },
              'POST',
            );
      router.push(`/battle/${result.id}`);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Could not start a rematch.');
      setBusy(false);
    }
  }
  return (
    <button type="button" className="btn-primary" disabled={busy} onClick={() => void rematch()}>
      <RotateCcw className="h-4 w-4" aria-hidden />
      {target.kind === 'quick' ? 'Play again' : 'Rematch'}
    </button>
  );
}
