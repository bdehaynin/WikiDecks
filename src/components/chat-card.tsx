'use client';

/**
 * components/chat-card.tsx
 * ---------------------------------------------------------------------------
 * Showing a card in a chat: the card inside a message, and the button that picks one.
 */

import { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Gavel, GalleryHorizontalEnd, Swords, type LucideIcon } from 'lucide-react';

import { catalogCardHref } from '@/lib/catalog-url-state';
import { lotIn, partyInviteIn, siteLinksIn, textBesideCard, type ChatCard } from '@/lib/chat-card';
import { cn } from '@/lib/cn';
import { auctionLotPath } from '@/lib/sale-notice';
import { matchesBlockedWords } from '@/lib/content-preferences';
import { useArtworkBlur, useBlockedWords } from '@/lib/settings';
import { buildCardShareUrl, isShareableCardId } from '@/lib/share';
import { PuzzleArtwork } from './puzzle-artwork';
import { RarityLabel } from './rarity-badge';
import { useToast } from './toast-provider';
import { usePictureFailed } from './use-picture-failed';

const OwnedCardPicker = dynamic(
  () => import('./owned-card-picker').then((module) => module.OwnedCardPicker),
  { loading: () => null },
);

/** The card a message shows; its details open in the catalog. */
export function ChatCardTile({ card, className }: { card: ChatCard; className?: string }) {
  const [blur] = useArtworkBlur();
  const [words] = useBlockedWords();
  const blurred = blur && (card.isSensitive || matchesBlockedWords(words, card.displayTitle));
  const { failed, picture } = usePictureFailed(card.imageUrl);
  return (
    <Link
      prefetch={false}
      href={catalogCardHref(card)}
      className={cn(
        'block w-44 max-w-full overflow-hidden rounded-xl border border-surface-border bg-surface-raised text-left transition-colors hover:border-blue-500',
        className,
      )}
    >
      <span className="block h-28 overflow-hidden">
        {card.imageUrl && !failed ? (
          // eslint-disable-next-line @next/next/no-img-element -- Wikimedia artwork URL
          <img
            {...picture}
            src={card.imageUrl}
            alt=""
            loading="lazy"
            className={cn('h-full w-full object-cover', blurred && 'scale-110 blur-[8px]')}
          />
        ) : (
          <span
            aria-hidden
            className="flex h-full items-center justify-center bg-blue-500/10 text-blue-700 dark:text-blue-300"
          >
            <PuzzleArtwork />
          </span>
        )}
      </span>
      <span className="block px-3 py-2">
        <span className="line-clamp-2 break-words text-sm font-semibold text-ink">
          {card.displayTitle}
        </span>
        <RarityLabel rarity={card.rarity} className="text-xs" />
      </span>
    </Link>
  );
}

/** A place on the site a message leads to. */
function PlaceTile({
  href,
  icon: Icon,
  title,
  action,
}: {
  href: string;
  icon: LucideIcon;
  title: string;
  action: string;
}) {
  return (
    <Link
      prefetch={false}
      href={href}
      className="flex w-56 max-w-full items-center gap-3 rounded-xl border border-surface-border bg-surface-raised p-3 text-left transition-colors hover:border-blue-500"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-700 dark:text-blue-300">
        <Icon className="h-5 w-5" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-ink">{title}</span>
        <span className="block text-xs text-blue-700 dark:text-blue-300">{action}</span>
      </span>
    </Link>
  );
}

type Message = { content: string; card?: ChatCard };

const inviteIn = ({ content, card }: Message) =>
  card ? null : partyInviteIn(content, window.location.host);

const auctionIn = ({ content, card }: Message) =>
  card ? null : lotIn(content, window.location.host);

/** A message's words without the address of what it shows. */
export function messageText(message: Message): string {
  if (message.card) return textBesideCard(message.content, message.card.id);
  return (inviteIn(message) ?? auctionIn(message))?.text ?? message.content;
}

/** Those words on screen, with the addresses of this site as links. */
export function MessageWords({ message }: { message: Message }) {
  return siteLinksIn(messageText(message), window.location.host).map(({ text, path }, index) =>
    path ? (
      <Link key={index} prefetch={false} href={path} className="break-all underline">
        {text}
      </Link>
    ) : (
      text
    ),
  );
}

/** The card, the group battle or the lot a message shows, or null. */
export function messageShows(message: Message) {
  if (message.card) return <ChatCardTile card={message.card} />;
  // Once a group battle is over, the same page shows its ranking.
  const invite = inviteIn(message);
  if (invite)
    return (
      <PlaceTile
        href={`/battle/group/${invite.code}`}
        icon={Swords}
        title="Group battle"
        action={`Open ${invite.code}`}
      />
    );
  const lot = auctionIn(message);
  return lot ? (
    <PlaceTile
      href={auctionLotPath(lot.lotId)}
      icon={Gavel}
      title="Auction"
      action="See the bids"
    />
  ) : null;
}

/** Picks one of the player's cards and sends it. `onShow` gets the message to send. */
export function ShowCardButton({
  disabled,
  onShow,
  className,
}: {
  disabled: boolean;
  onShow: (content: string) => void;
  className?: string;
}) {
  const [picking, setPicking] = useState(false);
  const { notify } = useToast();
  return (
    <>
      <button
        type="button"
        onClick={() => setPicking(true)}
        disabled={disabled}
        aria-label="Show a card"
        title="Show a card"
        className={cn('btn-ghost shrink-0 !px-3', className)}
      >
        <GalleryHorizontalEnd className="h-4 w-4" aria-hidden />
      </button>
      {picking ? (
        <OwnedCardPicker
          title="Show a card"
          onClose={() => setPicking(false)}
          onSelect={(card) => {
            setPicking(false);
            if (isShareableCardId(card.id)) {
              onShow(buildCardShareUrl(window.location.origin, card.id));
            } else notify('This card can’t be shown yet.');
          }}
        />
      ) : null}
    </>
  );
}
