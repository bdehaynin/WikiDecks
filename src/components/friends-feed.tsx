'use client';

/**
 * components/friends-feed.tsx
 * ---------------------------------------------------------------------------
 * "This week with friends": big pulls, battles won and achievements of the
 * player's friends, with a one-tap "Bravo". Your own moments show too, with
 * the bravos your friends gave them, but the panel stays hidden until a
 * friend is in it.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { PartyPopper, Sparkles, Swords, Trophy } from 'lucide-react';

import {
  cheerFriendMoment,
  errorMessage,
  getFriendsFeed,
  type FriendsFeedItem,
} from '@/lib/api-client';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { catalogCardHref } from '@/lib/catalog-url-state';
import { foldWins, timeAgo } from '@/lib/friends-feed';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { FRIENDS_CHANGED_EVENT } from '@/lib/rewards-events';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import { RarityLabel } from './rarity-badge';

/** One friend's evening can fill the week: the rest waits behind a button. */
const SHOWN_FIRST = 5;

const ICONS = { pull: Sparkles, win: Swords, achievement: Trophy } as const;

function isRarity(value: string | null): value is RarityTier {
  return RARITY_TIERS.includes(value as RarityTier);
}

function bravoCount(n: number) {
  return `${n} bravo${n === 1 ? '' : 's'}`;
}

export function FriendsFeed() {
  const { data: session, status } = useSession();
  const playerId = session?.user?.id;
  const [items, setItems] = useState<FriendsFeedItem[] | null>(() => lastAnswer('feed', playerId));
  useEffect(() => {
    if (items) keepAnswer('feed', playerId, items);
  }, [items, playerId]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems((await getFriendsFeed()).items);
      setError('');
    } catch (cause) {
      setError(errorMessage(cause, 'Could not load the friends feed.'));
    }
  }, []);
  useVisiblePolling(load, 60_000, status === 'authenticated');
  useEffect(() => {
    const changed = () => void load();
    window.addEventListener(FRIENDS_CHANGED_EVENT, changed);
    return () => window.removeEventListener(FRIENDS_CHANGED_EVENT, changed);
  }, [load]);

  async function cheer(key: string) {
    setBusy(key);
    try {
      const result = await cheerFriendMoment(key);
      setItems(
        (current) =>
          current?.map((item) =>
            item.key === key ? { ...item, cheers: result.cheers, cheered: true } : item,
          ) ?? current,
      );
    } catch (cause) {
      setError(errorMessage(cause, 'Could not send that bravo.'));
    } finally {
      setBusy(null);
    }
  }

  if (status !== 'authenticated') return null;
  // Nothing until it is read: most players have no friend in it, and a "Loading" panel that
  // then vanished moved the page twice. If it never loads, the friends list below says so.
  if (items === null) return null;

  const rows = foldWins(items);
  // With no friend in it, "This week with friends" would only list your own
  // pulls: the friends list below already invites you to add someone.
  if (!items.some((item) => !item.mine || item.cheers > 0)) return null;

  return (
    <section className="panel space-y-3 p-4" aria-label="This week with friends">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
        <PartyPopper className="h-4 w-4 text-ink-accent" aria-hidden />
        This week with friends
      </h2>
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      {rows.length ? (
        <ul className="divide-y divide-surface-border last:-mb-2">
          {(showAll ? rows : rows.slice(0, SHOWN_FIRST)).map((item) => {
            const Icon = ICONS[item.kind];
            return (
              <li key={item.key} className="flex flex-wrap items-center gap-3 py-2.5">
                <Icon className="h-4 w-4 shrink-0 text-ink-secondary" aria-hidden />
                <p className="min-w-[8rem] flex-1 text-sm text-ink-body">
                  {item.mine ? (
                    <span className="font-semibold text-ink">You</span>
                  ) : (
                    <Link
                      prefetch={false}
                      href={`/profile?userId=${item.userId}`}
                      className="font-semibold text-ink hover:underline"
                    >
                      <span translate="no">{item.username}</span>
                    </Link>
                  )}{' '}
                  {item.verb}
                  {item.times > 1 ? ` ${item.times} times` : ''}
                  {item.subject ? ' ' : ''}
                  {item.kind === 'pull' && item.cardId ? (
                    <>
                      {isRarity(item.rarity) ? (
                        <>
                          {/^U/.test(item.rarity) ? 'an' : 'a'} <RarityLabel rarity={item.rarity} />
                          ,{' '}
                        </>
                      ) : null}
                      <Link
                        prefetch={false}
                        href={catalogCardHref({
                          id: item.cardId,
                          displayTitle: item.subject ?? '',
                        })}
                        className="font-medium hover:underline"
                      >
                        {item.subject}
                      </Link>
                    </>
                  ) : item.subject ? (
                    <span className="font-medium">{item.subject}</span>
                  ) : null}
                  <span className="block text-xs text-ink-muted">{timeAgo(item.at)}</span>
                </p>
                {item.mine ? (
                  item.cheers ? (
                    <span className="shrink-0 text-xs text-ink-secondary">
                      {bravoCount(item.cheers)}
                    </span>
                  ) : null
                ) : (
                  <button
                    type="button"
                    className={`btn-ghost shrink-0 !px-3 !py-1.5 text-xs`}
                    disabled={item.cheered || busy !== null}
                    aria-pressed={item.cheered}
                    aria-label={
                      item.cheered
                        ? `You said bravo to ${item.username}`
                        : `Say bravo to ${item.username}`
                    }
                    onClick={() => void cheer(item.key)}
                  >
                    <PartyPopper className="h-3.5 w-3.5" aria-hidden />
                    {item.cheered ? 'Bravo sent' : 'Bravo'}
                    {item.cheers ? ` · ${item.cheers}` : ''}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {rows.length > SHOWN_FIRST ? (
        <button
          type="button"
          className="btn-ghost w-full !py-2 text-sm"
          aria-expanded={showAll}
          onClick={() => setShowAll((current) => !current)}
        >
          {showAll ? 'Show less' : `Show ${rows.length - SHOWN_FIRST} more`}
        </button>
      ) : null}
    </section>
  );
}
