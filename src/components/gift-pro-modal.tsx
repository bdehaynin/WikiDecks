'use client';

/**
 * components/gift-pro-modal.tsx
 * ---------------------------------------------------------------------------
 * "Gift PRO to a friend": pick a friend, pick 1, 3, 6 or 12 months, pay once
 * through Stripe Checkout. The server re-checks everything (price table,
 * friendship, the friend not already paying for PRO); the webhook grants it.
 * An optional short note travels with the gift and shows in the surprise.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Gift, Loader2, Search } from 'lucide-react';

import { errorMessage, listFriends, startCheckout, type FriendView } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import {
  getProGiftOption,
  giftDiscountPercent,
  giftDurationLabel,
  PRO_GIFT_NOTE_MAX,
  PRO_GIFT_OPTIONS,
} from '@/lib/pro-gifts';

import { ModalShell } from './modal-shell';
import { usePrices, usePurchaseLock } from './price-provider';
import { UserAvatar } from './user-avatar';

export function GiftProModal({
  onClose,
  initialMonths = 3,
}: {
  onClose: () => void;
  initialMonths?: number;
}) {
  const { formatPrice, chargeFor } = usePrices();
  const purchaseLock = usePurchaseLock();
  const [friends, setFriends] = useState<FriendView[] | null>(null);
  const [friendId, setFriendId] = useState<string | null>(null);
  const [months, setMonths] = useState(initialMonths);
  const [query, setQuery] = useState('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listFriends()
      .then((result) => {
        if (!cancelled) setFriends(result.friends);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setFriends([]);
          setError(errorMessage(cause, 'Could not load your friends.'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const option = getProGiftOption(months) ?? { months: 1, priceCents: 799 };
  const friend = friends?.find((entry) => entry.userId === friendId) ?? null;

  async function gift() {
    if (pending || !friend || purchaseLock) return;
    setPending(true);
    setError(null);
    try {
      const session = await startCheckout(
        'pro_gift',
        undefined,
        undefined,
        chargeFor(option.priceCents),
        { recipientId: friend.userId, months: option.months, note: note.trim() || undefined },
      );
      if (!session.url) throw new Error('Checkout started but no redirect URL was returned.');
      window.location.href = session.url;
    } catch (cause) {
      setError(errorMessage(cause, 'Checkout failed. Please try again.'));
      setPending(false);
    }
  }

  const needle = query.trim().toLowerCase();
  const shown = (friends ?? []).filter(
    (entry) => !needle || entry.username.toLowerCase().includes(needle),
  );
  const price = formatPrice(option.priceCents);

  return (
    <ModalShell title="Gift PRO to a friend" onClose={onClose} inContent>
      <p className="flex items-start gap-2 text-sm leading-relaxed text-ink-secondary">
        <Gift className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden />
        One-time payment, no subscription. Your friend&apos;s PRO starts right away, with a surprise
        waiting on their next visit.
      </p>

      <div role="radiogroup" aria-label="Gift length" className="grid grid-cols-4 gap-2">
        {PRO_GIFT_OPTIONS.map((entry) => {
          const selected = entry.months === months;
          const discount = giftDiscountPercent(entry);
          return (
            <button
              key={entry.months}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setMonths(entry.months)}
              className={cn(
                'flex flex-col items-center gap-0.5 rounded-xl border px-1 py-2.5 text-center transition-colors',
                selected
                  ? 'border-amber-400 bg-amber-400/10'
                  : 'border-line hover:bg-surface-raised',
              )}
            >
              <span className="text-sm font-bold text-ink">{giftDurationLabel(entry.months)}</span>
              <span className="text-xs text-ink-secondary">{formatPrice(entry.priceCents)}</span>
              {discount > 0 ? (
                <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  -{discount}%
                </span>
              ) : (
                <span className="h-[18px]" aria-hidden />
              )}
            </button>
          );
        })}
      </div>

      <section aria-labelledby="gift-friend" className="space-y-2">
        <h3 id="gift-friend" className="text-sm font-semibold text-ink">
          Choose a friend
        </h3>
        {friends === null ? (
          <p className="flex items-center gap-2 text-sm text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading friends…
          </p>
        ) : friends.length === 0 ? (
          <p className="text-sm text-ink-secondary">
            Your friends list is empty.{' '}
            <Link
              href="/friends"
              className="font-semibold text-sky-600 underline"
              onClick={onClose}
            >
              Add friends
            </Link>{' '}
            to gift them PRO.
          </p>
        ) : (
          <>
            <label className="border-line flex items-center gap-2 rounded-xl border px-3 py-2 focus-within:border-amber-400">
              <Search className="h-4 w-4 text-ink-muted" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search"
                aria-label="Search friends"
                className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-muted"
              />
            </label>
            <ul
              role="radiogroup"
              aria-label="Friend"
              className="max-h-44 space-y-1 overflow-y-auto pr-1"
            >
              {shown.map((entry) => {
                const selected = entry.userId === friendId;
                return (
                  <li key={entry.userId}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setFriendId(entry.userId)}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm transition-colors',
                        selected
                          ? 'border-amber-400 bg-amber-400/10 text-ink'
                          : 'border-transparent text-ink-body hover:bg-surface-raised',
                      )}
                    >
                      <UserAvatar
                        username={entry.username}
                        src={entry.avatar}
                        avatarCard={entry.avatarCard}
                        size={28}
                      />
                      <span className="min-w-0 flex-1 truncate font-medium">{entry.username}</span>
                    </button>
                  </li>
                );
              })}
              {shown.length === 0 ? (
                <li className="px-3 py-2 text-sm text-ink-muted">No friend matches.</li>
              ) : null}
            </ul>
          </>
        )}
      </section>

      <label className="block space-y-1">
        <span className="flex items-center justify-between text-sm font-semibold text-ink">
          A short note (optional)
          <span className="text-xs font-normal text-ink-muted">
            {Array.from(note).length}/{PRO_GIFT_NOTE_MAX}
          </span>
        </span>
        <input
          type="text"
          value={note}
          maxLength={PRO_GIFT_NOTE_MAX}
          onChange={(event) =>
            setNote(Array.from(event.target.value).slice(0, PRO_GIFT_NOTE_MAX).join(''))
          }
          placeholder="Happy holidays!"
          className="border-line w-full rounded-xl border bg-transparent px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-muted focus:border-amber-400"
        />
      </label>

      {purchaseLock ? (
        <p role="status" className="text-sm text-ink-secondary">
          {purchaseLock.message}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}

      <button
        type="button"
        onClick={() => void gift()}
        disabled={pending || !friend || purchaseLock !== null}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--pro-action-bg)] px-4 py-3 text-sm font-bold text-[var(--pro-action-text)] ring-1 ring-inset ring-[var(--pro-action-border)] transition-colors hover:bg-[var(--pro-action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
        {purchaseLock
          ? purchaseLock.label
          : pending
            ? 'Starting checkout…'
            : friend
              ? `Gift to ${friend.username} · ${price}`
              : `Choose a friend · ${price}`}
      </button>
    </ModalShell>
  );
}
