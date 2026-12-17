'use client';

/**
 * components/tactical-duels-view.tsx
 * ---------------------------------------------------------------------------
 * Challenge-based 1v1 duels: 3v3 decks, DEF-summed HP, alternating turns.
 *
 * Three panels: issue a challenge (rival lookup + 3-copy deck), the inbox
 * (incoming to accept with a deck, outgoing to cancel, live to open), and
 * the board (HP bars, unused cards to attack with, the defender's quiz,
 * and the result with minted purses). Live boards poll so both duelists
 * see turns land without refreshing.
 */

import { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Heart, Loader2, Search, Swords, Trophy } from 'lucide-react';

import {
  acceptTacticalDuel,
  answerTacticalTurn,
  cancelTacticalDuel,
  createTacticalDuel,
  declineTacticalDuel,
  errorMessage,
  getCollection,
  getTacticalDuel,
  listTacticalDuels,
  lookupPlayer,
  playTacticalTurn,
  type CollectionCard,
  type TacticalDuelView,
  type TacticalTurn,
} from '@/lib/api-client';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useVisiblePolling } from '@/lib/use-visible-polling';

import { useToast } from './toast-provider';

const POLL_MS = 10_000;

export function TacticalDuelsView() {
  const { data: session, status } = useSession();
  const { notify } = useToast();

  const [inbox, setInbox] = useState<Awaited<ReturnType<typeof listTacticalDuels>> | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setInbox(await listTacticalDuels());
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load tactical duels.'));
    }
  }, [notify]);

  useEffect(() => {
    if (status === 'authenticated') void load();
  }, [status, load]);

  if (status !== 'authenticated' || !session?.user) return null;

  return (
    <div className="space-y-4">
      <ChallengeForm
        onChallenged={(duelId) => {
          void load();
          setOpenId(duelId);
        }}
      />
      <DuelInbox inbox={inbox} onChanged={() => void load()} onOpen={setOpenId} />
      {openId ? (
        <DuelBoard duelId={openId} onChanged={() => void load()} onClose={() => setOpenId(null)} />
      ) : null}
    </div>
  );
}

function ChallengeForm({ onChallenged }: { onChallenged: (duelId: string) => void }) {
  const { notify } = useToast();
  const [username, setUsername] = useState('');
  const [cards, setCards] = useState<CollectionCard[]>([]);
  const [deck, setDeck] = useState<string[]>([]);
  const [isWorking, setIsWorking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getCollection({ limit: 200 })
      .then((payload) => {
        if (!cancelled) setCards(payload.cards.filter((card) => !card.inAuction));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  function toggle(id: string) {
    setDeck((current) => {
      if (current.includes(id)) return current.filter((entry) => entry !== id);
      if (current.length >= 3) return current;
      return [...current, id];
    });
  }

  async function challenge() {
    const name = username.trim();
    if (!name || deck.length !== 3 || isWorking) return;
    setIsWorking(true);
    try {
      const player = await lookupPlayer(name);
      if (player.isSelf) {
        notify('You cannot duel yourself.');
        return;
      }
      const result = await createTacticalDuel(player.id, deck);
      notify(`Challenge sent to ${player.username}. They strike first if they accept.`, 'success');
      setUsername('');
      setDeck([]);
      onChallenged(result.duelId);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not send the challenge.'));
    } finally {
      setIsWorking(false);
    }
  }

  return (
    <section aria-label="Challenge a player" className="panel space-y-3 p-4">
      <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
        <Swords className="h-4 w-4 text-red-400" aria-hidden />
        Challenge a player
      </h2>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            type="text"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="Rival username…"
            aria-label="Rival username"
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <button
          type="button"
          onClick={() => void challenge()}
          disabled={isWorking || deck.length !== 3 || !username.trim()}
          className="btn-primary"
        >
          {isWorking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          Challenge ({deck.length}/3)
        </button>
      </div>
      {cards.length > 0 ? (
        <ul className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto rounded-lg bg-surface-sunken p-2 ring-1 ring-surface-border sm:grid-cols-2">
          {cards.map((card) => {
            const active = deck.includes(card.userCardId);
            return (
              <li key={card.userCardId}>
                <button
                  type="button"
                  onClick={() => toggle(card.userCardId)}
                  aria-pressed={active}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ring-1 ring-inset transition-colors',
                    active
                      ? 'bg-red-500/15 text-red-900 ring-red-500/60 dark:text-white'
                      : 'bg-surface-raised/40 hover:bg-surface-raised/70 text-ink-secondary ring-transparent',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{card.displayTitle}</span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-muted">
                    {card.atk}/{card.def}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-slate-500">Choose three available cards for your team.</p>
      )}
    </section>
  );
}

function DuelInbox({
  inbox,
  onChanged,
  onOpen,
}: {
  inbox: Awaited<ReturnType<typeof listTacticalDuels>> | null;
  onChanged: () => void;
  onOpen: (duelId: string) => void;
}) {
  const { notify } = useToast();
  const [cards, setCards] = useState<CollectionCard[]>([]);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [deck, setDeck] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void getCollection({ limit: 200 })
      .then((payload) => {
        if (!cancelled) setCards(payload.cards.filter((card) => !card.inAuction));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function accept(duelId: string) {
    if (deck.length !== 3 || acceptingId) {
      notify('Choose three cards before accepting. You will attack first.');
      return;
    }
    setAcceptingId(duelId);
    try {
      await acceptTacticalDuel(duelId, deck);
      notify('Challenge accepted. You attack first.', 'success');
      setDeck([]);
      onChanged();
      onOpen(duelId);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not accept.'));
    } finally {
      setAcceptingId(null);
    }
  }

  async function decline(duelId: string) {
    try {
      await declineTacticalDuel(duelId);
      onChanged();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not decline.'));
    }
  }

  async function cancel(duelId: string) {
    try {
      await cancelTacticalDuel(duelId);
      onChanged();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not cancel.'));
    }
  }

  if (!inbox) return null;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <section aria-label="Incoming challenges" className="panel space-y-2 p-4">
        <h3 className="text-xs font-medium uppercase tracking-wider text-slate-500">
          Incoming ({inbox.incoming.length})
        </h3>
        {inbox.incoming.length === 0 ? (
          <p className="text-xs text-slate-500">No open challenges.</p>
        ) : (
          <ul className="space-y-2">
            {inbox.incoming.map((row) => (
              <li
                key={row.id}
                className="rounded-lg bg-surface-sunken p-2.5 ring-1 ring-surface-border"
              >
                <p className="text-sm text-ink-body">
                  <span className="font-semibold text-ink">{row.challenger.username}</span> wants to
                  duel
                </p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void accept(row.id)}
                    disabled={acceptingId !== null}
                    className="btn-primary flex-1 !px-3 !py-1.5 text-xs"
                  >
                    Accept with team ({deck.length}/3)
                  </button>
                  <button
                    type="button"
                    onClick={() => void decline(row.id)}
                    className="btn-ghost !px-3 !py-1.5 text-xs"
                  >
                    Decline
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-slate-600">
          Choose three available cards, then accept. You attack first.
        </p>
        <DeckPicker
          cards={cards}
          deck={deck}
          onToggle={(id) =>
            setDeck((current) => {
              if (current.includes(id)) return current.filter((entry) => entry !== id);
              if (current.length >= 3) return current;
              return [...current, id];
            })
          }
        />
      </section>

      <section aria-label="Outgoing challenges" className="panel space-y-2 p-4">
        <h3 className="text-xs font-medium uppercase tracking-wider text-slate-500">
          Outgoing ({inbox.outgoing.length})
        </h3>
        {inbox.outgoing.length === 0 ? (
          <p className="text-xs text-slate-500">No outgoing challenges.</p>
        ) : (
          <ul className="space-y-2">
            {inbox.outgoing.map((row) => (
              <li
                key={row.id}
                className="flex items-center gap-2 rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border"
              >
                <span className="min-w-0 flex-1 truncate text-sm text-ink-secondary">
                  vs {row.opponent.username}
                </span>
                <button
                  type="button"
                  onClick={() => void cancel(row.id)}
                  className="btn-ghost !px-3 !py-1.5 text-xs"
                >
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Live duels" className="panel space-y-2 p-4">
        <h3 className="text-xs font-medium uppercase tracking-wider text-slate-500">
          Live ({inbox.active.length})
        </h3>
        {inbox.active.length === 0 ? (
          <p className="text-xs text-slate-500">No active duels.</p>
        ) : (
          <ul className="space-y-2">
            {inbox.active.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => onOpen(row.id)}
                  className="flex w-full items-center gap-2 rounded-lg bg-surface-sunken px-3 py-2 text-left ring-1 ring-surface-border transition-colors hover:border-slate-500"
                >
                  <span className="min-w-0 flex-1 truncate text-sm text-ink-body">
                    vs {row.opponent.username}
                  </span>
                  {row.turnMine ? (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Your turn
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-500">Waiting</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function DeckPicker({
  cards,
  deck,
  onToggle,
}: {
  cards: CollectionCard[];
  deck: string[];
  onToggle: (id: string) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <ul className="grid max-h-48 grid-cols-1 gap-1 overflow-y-auto rounded-lg bg-surface-sunken p-1.5 ring-1 ring-surface-border">
      {cards.map((card) => {
        const active = deck.includes(card.userCardId);
        return (
          <li key={card.userCardId}>
            <button
              type="button"
              onClick={() => onToggle(card.userCardId)}
              aria-pressed={active}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs ring-1 ring-inset transition-colors',
                active
                  ? 'bg-red-500/15 text-red-900 ring-red-500/60 dark:text-white'
                  : 'bg-surface-raised/40 hover:bg-surface-raised/70 text-ink-secondary ring-transparent',
              )}
            >
              <span className="min-w-0 flex-1 truncate">{card.displayTitle}</span>
              <span className="shrink-0 font-mono tabular-nums text-slate-500">
                {card.atk}/{card.def}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function DuelBoard({
  duelId,
  onChanged,
  onClose,
}: {
  duelId: string;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { data: session } = useSession();
  const { notify } = useToast();
  const [view, setView] = useState<TacticalDuelView | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [isWorking, setIsWorking] = useState(false);

  const userId = session?.user?.id ?? null;

  const load = useCallback(async () => {
    try {
      const result = await getTacticalDuel(duelId);
      setView(result.view);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load the duel.'));
    }
  }, [duelId, notify]);

  useVisiblePolling(
    load,
    POLL_MS,
    !['COMPLETED', 'CANCELLED', 'DECLINED'].includes(view?.status ?? ''),
  );

  if (!view || !userId) {
    return (
      <div className="panel flex h-40 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
      </div>
    );
  }

  const mineFirst = view.challenger.id === userId;
  const myHp = mineFirst ? view.challengerHp : view.opponentHp;
  const foeHp = mineFirst ? view.opponentHp : view.challengerHp;
  const myMaxHp = mineFirst ? view.challengerMaxHp : view.opponentMaxHp;
  const foeMaxHp = mineFirst ? view.opponentMaxHp : view.challengerMaxHp;
  const myDeck = mineFirst ? view.challengerDeck : view.opponentDeck;
  const myTurn = view.turnUserId === userId && view.status === 'ACTIVE';
  const openTurn: TacticalTurn | null = view.openTurn;
  const iAttacked = view.turnOpen && !openTurn;

  async function attack(userCardId: string) {
    if (isWorking) return;
    setIsWorking(true);
    try {
      await playTacticalTurn(duelId, userCardId);
      await load();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not play that card.'));
    } finally {
      setIsWorking(false);
    }
  }

  async function answer() {
    if (!openTurn || isWorking || !view) return;
    const picked = openTurn.questions.map((_, index) => answers[index]);
    if (picked.some((entry) => entry === undefined)) {
      notify('Answer every question first.');
      return;
    }
    setIsWorking(true);
    try {
      const result = await answerTacticalTurn(
        duelId,
        picked as number[],
        openTurn.attackUserCardId,
      );
      const mineFirst = view.challenger.id === userId;
      const myCoins = mineFirst ? result.turn.challengerCoins : result.turn.opponentCoins;
      notify(
        result.turn.over
          ? result.turn.winnerId === userId
            ? `Duel over - victory! +${formatWikicoins(myCoins)} earned.`
            : result.turn.winnerId === null
              ? `Duel over - draw. +${formatWikicoins(myCoins)} each.`
              : 'You lost this duel.'
          : `${result.turn.correct}/${openTurn.questionCount} right - ${result.turn.damage} damage dealt.`,
        result.turn.over ? 'info' : 'success',
      );
      setAnswers({});
      await load();
      onChanged();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not submit answers.'));
    } finally {
      setIsWorking(false);
    }
  }

  return (
    <section aria-label="Duel board" className="panel space-y-4 p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">
          {view.challenger.username} vs {view.opponent.username}
        </h2>
        <button type="button" onClick={onClose} className="btn-ghost !px-3 !py-1.5 text-xs">
          Close
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <HpBar label="You" hp={myHp} maxHp={myMaxHp} />
        <HpBar label="Rival" hp={foeHp} maxHp={foeMaxHp} />
      </div>

      {view.status === 'COMPLETED' ? (
        <p
          role="status"
          className="rounded-xl bg-amber-400/10 px-4 py-3 text-center text-sm text-amber-700 ring-1 ring-inset ring-amber-400/30 dark:text-amber-200"
        >
          <Trophy className="mr-1.5 inline h-4 w-4" aria-hidden />
          {view.abandoned
            ? view.winnerId === null
              ? 'Draw. Nobody played for a day, so the duel ended without rewards.'
              : view.winnerId === userId
                ? 'Victory. The other player stopped playing for a day, so the duel ended without rewards.'
                : 'Defeat. You did not play for a day, so the duel ended without rewards.'
            : view.winnerId === null
              ? 'Draw. Both players receive the draw reward.'
              : view.winnerId === userId
                ? 'Victory! WikiCoins earned.'
                : 'Defeat. The other player receives the winning reward.'}
        </p>
      ) : null}

      {view.status === 'ACTIVE' && !openTurn && !iAttacked ? (
        <div>
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-slate-500">
            {myTurn ? 'Choose an unused card to attack' : 'Waiting for their attack…'}
          </h3>
          <ul className="grid gap-2 sm:grid-cols-3">
            {myDeck.map((card) => {
              const used = view.usedCards.includes(card.userCardId);
              return (
                <li key={card.userCardId}>
                  <button
                    type="button"
                    disabled={!myTurn || used || isWorking}
                    onClick={() => void attack(card.userCardId)}
                    className={cn(
                      'w-full rounded-xl border p-3 text-left transition-colors',
                      used
                        ? 'border-surface-border bg-surface-sunken opacity-40'
                        : myTurn
                          ? 'border-red-500/50 bg-red-500/10 hover:bg-red-500/20'
                          : 'border-surface-border bg-surface-sunken',
                    )}
                  >
                    <p className="truncate text-sm font-semibold text-ink">
                      {card.displayTitle} {used ? '(spent)' : ''}
                    </p>
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-ink-muted">
                      {card.atk} ATK · {card.def} DEF · {card.rarityLabel}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {iAttacked ? (
        <p
          className="rounded-xl bg-surface-sunken px-4 py-3 text-center text-xs text-ink-muted ring-1 ring-surface-border"
          aria-live="polite"
        >
          Waiting for your opponent’s answers…
        </p>
      ) : null}

      {openTurn ? (
        <div className="space-y-3 rounded-xl bg-surface-sunken p-4 ring-1 ring-surface-border">
          <h3 className="text-sm font-semibold text-ink">
            Defend against {openTurn.attackCard.displayTitle}
            <span className="ml-2 font-mono text-xs tabular-nums text-ink-muted">
              Up to {formatNumber(openTurn.attackCard.atk)} damage · your HP{' '}
              {formatNumber(openTurn.defenderHp)}
            </span>
          </h3>
          <p className="text-xs text-ink-muted">
            Damage equals ATK × the fraction of answers you miss. Answer them all correctly to block
            the attack.
          </p>
          <ol className="space-y-3">
            {openTurn.questions.map((question, index) => (
              <li key={question.id}>
                <p className="text-sm text-ink-body">
                  {index + 1}. {question.prompt}
                </p>
                <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                  {question.options.map((option, optionIndex) => (
                    <label
                      key={optionIndex}
                      className={cn(
                        'flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-inset transition-colors',
                        answers[index] === optionIndex
                          ? 'bg-blue-500/15 text-blue-900 ring-blue-500/60 dark:text-white'
                          : 'bg-surface-raised/40 hover:bg-surface-raised/70 text-ink-secondary ring-transparent',
                      )}
                    >
                      <input
                        type="radio"
                        name={`tactical-q-${openTurn.attackUserCardId}-${index}`}
                        checked={answers[index] === optionIndex}
                        onChange={() =>
                          setAnswers((current) => ({ ...current, [index]: optionIndex }))
                        }
                        className="accent-blue-500"
                      />
                      {option}
                    </label>
                  ))}
                </div>
              </li>
            ))}
          </ol>
          <button
            type="button"
            onClick={() => void answer()}
            disabled={isWorking}
            className="btn-primary w-full"
          >
            {isWorking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            Submit answers
          </button>
        </div>
      ) : null}

      <p className="flex items-center gap-1.5 text-xs text-slate-500">
        <Heart className="h-3.5 w-3.5" aria-hidden />
        Spent: {view.usedCards.length}/6 · win at 0 rival HP; after six attacks, highest percentage
        of starting HP wins, then raw HP. An exact tie goes to the last defender.
      </p>
    </section>
  );
}

function HpBar({ label, hp, maxHp }: { label: string; hp: number; maxHp: number }) {
  const pct = maxHp > 0 ? Math.max(0, Math.min(100, Math.round((hp / maxHp) * 100))) : 0;
  return (
    <div className="rounded-xl bg-surface-sunken p-3 ring-1 ring-surface-border">
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-500">{label}</span>
        <span className="font-mono text-sm font-bold tabular-nums text-ink">
          {formatNumber(hp)} HP
        </span>
      </div>
      <div
        className="mt-2 h-2 overflow-hidden rounded-full bg-black/50"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${label} HP`}
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width]',
            hp > 0 ? 'bg-emerald-400' : 'bg-red-500',
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
