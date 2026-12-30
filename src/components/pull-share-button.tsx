'use client';

/**
 * Share button for a rare pull on the pack reveal.
 *
 * Phones and tablets get the system share sheet straight away. On a desktop
 * a small menu offers "Copy link" and "Post on X". Every route shares the
 * card's public page (`/card/<id>`), whose preview image shows the card.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { Link2, Share2 } from 'lucide-react';

import type { DisplayCard } from '@/lib/card-types';
import { aRarityCard } from '@/lib/card-seo';
import { cn } from '@/lib/cn';
import { rarityRank, type RarityTier } from '@/lib/scoring';
import {
  buildCardShareUrl,
  copyTextToClipboard,
  isShareableCardId,
  shareLink,
  touchShareSheet,
} from '@/lib/share';
import { focusFirstItem, moveInMenu } from '@/components/keyboard-groups';
import { useToast } from './toast-provider';

/** Pulls worth bragging about: Ultra Rare and up (the owner's call; Super Rares are too common). */
export function isShareworthyPull(rarity: RarityTier | undefined): boolean {
  return rarity !== undefined && rarityRank(rarity) >= rarityRank('ULTRA_RARE');
}

/** What the post says, before the link. */
export function pullShareText(card: Pick<DisplayCard, 'displayTitle' | 'rarityLabel'>): string {
  return `I just pulled ${card.displayTitle}, ${aRarityCard(card.rarityLabel)}, on WikiDecks!`;
}

/** X's compose page with the text and link filled in. */
export function buildXPostUrl(text: string, url: string): string {
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

export function PullShareButton({ card, className }: { card: DisplayCard; className?: string }) {
  const { notify } = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  // A new card on top closes any menu left open for the previous one.
  useEffect(() => setMenuOpen(false), [card.id]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  if (!isShareableCardId(card.id)) return null;

  const url = () => buildCardShareUrl(window.location.origin, card.id);
  const text = pullShareText(card);

  async function onShare() {
    const sheet = touchShareSheet();
    if (!sheet) {
      setMenuOpen((open) => !open);
      return;
    }
    const outcome = await shareLink(
      { title: `${card.displayTitle} · ${card.rarityLabel}`, text, url: url() },
      sheet,
    );
    if (outcome === 'copied') notify('Link copied. Anyone with it can see this card.', 'success');
    if (outcome === 'failed') notify('Could not share this card from this browser.', 'error');
  }

  async function onCopy() {
    setMenuOpen(false);
    const copied = await copyTextToClipboard(url());
    notify(
      copied
        ? 'Link copied. Anyone with it can see this card.'
        : 'Could not copy the link from this browser.',
      copied ? 'success' : 'error',
    );
  }

  const itemClass =
    'flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] focus-visible:bg-[var(--surface-hover)] focus-visible:outline-none';

  return (
    <div ref={wrapperRef} className={cn('relative', className)}>
      <button
        type="button"
        onClick={() => void onShare()}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        aria-label={`Share ${card.displayTitle}`}
        data-testid="pull-share-button"
        className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-amber-300 via-yellow-200 to-amber-400 p-2.5 text-sm font-bold text-amber-950 shadow-[0_0_12px_rgba(251,191,36,0.45)] ring-1 ring-inset ring-amber-500/40 transition-transform hover:scale-105 motion-safe:animate-pop-in sm:px-3 sm:py-2"
      >
        <Share2 className="h-5 w-5 sm:h-4 sm:w-4" aria-hidden />
        {/* Icon only on phones, where the arrows and dots leave little room. */}
        <span className="hidden sm:inline">Share</span>
      </button>
      {menuOpen ? (
        <div
          id={menuId}
          ref={focusFirstItem}
          role="menu"
          onKeyDown={moveInMenu}
          aria-label="Share this pull"
          className="absolute bottom-full right-0 z-40 mb-2 min-w-[10rem] rounded-xl border border-[var(--border2)] bg-[var(--surface)] p-1 shadow-xl sm:left-0 sm:right-auto"
        >
          <button type="button" role="menuitem" onClick={() => void onCopy()} className={itemClass}>
            <Link2 className="h-4 w-4" aria-hidden />
            Copy link
          </button>
          <a
            role="menuitem"
            href={buildXPostUrl(text, url())}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setMenuOpen(false)}
            className={itemClass}
          >
            <XLogo />
            Post on X
          </a>
        </div>
      ) : null}
    </div>
  );
}

function XLogo() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}
