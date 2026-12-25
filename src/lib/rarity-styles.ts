/**
 * lib/rarity-styles.ts
 * ---------------------------------------------------------------------------
 * Presentation tokens for each rarity tier.
 *
 * ## Why these are written out as literal strings
 *
 * Tailwind's scanner works on source text, so a class assembled at runtime
 * (`\`text-rarity-${slug}\``) is never generated and silently renders with no
 * colour. Every class below is therefore a complete, literal string in a file
 * the scanner reads, and lookups go through these maps.
 *
 * Text shades live in `globals.css` (`--rarity-*`), one set per theme. The card
 * face itself (`wiki-card.tsx`) carries its own pastel skins; these tokens
 * serve badges, chips, pickers and filter lists across the app, in the same hues.
 */

import type { RarityTier } from './scoring';

export interface RarityColors {
  base: string;
  glow: string;
}

/** Dots, frames and lights: the same hue as the tier's card face, in both themes. */
export const RARITY_COLORS: Record<RarityTier, RarityColors> = {
  COMMON: { base: '#4fae7c', glow: 'rgba(79, 174, 124, 0.35)' },
  PC: { base: '#5ea2e8', glow: 'rgba(94, 162, 232, 0.35)' },
  RARE: { base: '#9a7ff0', glow: 'rgba(154, 127, 240, 0.4)' },
  SUPER_RARE: { base: '#ec7fbf', glow: 'rgba(236, 127, 191, 0.45)' },
  ULTRA_RARE: { base: '#f0803c', glow: 'rgba(240, 128, 60, 0.5)' },
  LEGENDARY: { base: '#e2a012', glow: 'rgba(226, 160, 18, 0.55)' },
};

/** Text colour for the tier name. */
export const RARITY_TEXT: Record<RarityTier, string> = {
  COMMON: 'text-rarity-common',
  PC: 'text-rarity-pc',
  RARE: 'text-rarity-rare',
  SUPER_RARE: 'text-rarity-super-rare',
  ULTRA_RARE: 'text-rarity-ultra-rare',
  LEGENDARY: 'text-rarity-legendary',
};

/** Filled chip used for the tier name on a card and in filter lists. */
export const RARITY_CHIP: Record<RarityTier, string> = {
  COMMON: 'bg-rarity-common/15 text-rarity-common ring-1 ring-inset ring-rarity-common/40',
  PC: 'bg-rarity-pc/15 text-rarity-pc ring-1 ring-inset ring-rarity-pc/40',
  RARE: 'bg-rarity-rare/15 text-rarity-rare ring-1 ring-inset ring-rarity-rare/40',
  SUPER_RARE:
    'bg-rarity-super-rare/15 text-rarity-super-rare ring-1 ring-inset ring-rarity-super-rare/40',
  ULTRA_RARE:
    'bg-rarity-ultra-rare/15 text-rarity-ultra-rare ring-1 ring-inset ring-rarity-ultra-rare/40',
  LEGENDARY:
    'bg-rarity-legendary/15 text-rarity-legendary ring-1 ring-inset ring-rarity-legendary/40',
};

/** Colour of the holographic sweep that crosses a card, per tier with a holographic border. */
const HOLO_SWEEP: Partial<Record<RarityTier, string>> = {
  SUPER_RARE: 'rgba(139, 92, 246, 0.45)',
  ULTRA_RARE: 'rgba(236, 72, 153, 0.5)',
  LEGENDARY: 'rgba(245, 158, 11, 0.55)',
};

/** `--rarity-glow` for the `holo-border` overlay in `wiki-card.tsx`. */
export function rarityStyle(rarity: RarityTier): Record<string, string> {
  return { '--rarity-glow': HOLO_SWEEP[rarity] ?? RARITY_COLORS[rarity].glow };
}

/**
 * Holographic border accents per tier, applied when `hasHolographicBorder`
 * (see `lib/cards/variants.ts`) holds. Literal strings so the Tailwind
 * scanner generates them; the animated shimmer sweep itself lives on the
 * `holo-border` overlay in `wiki-card.tsx`. Lower tiers map to empty (the
 * gate never applies them - the map stays total over the enum).
 */
export const HOLO_BORDER: Record<RarityTier, string> = {
  COMMON: '',
  PC: '',
  RARE: '',
  SUPER_RARE: 'ring-2 ring-violet-400/70 shadow-[0_0_24px_-4px_rgba(139,92,246,0.55)]',
  ULTRA_RARE: 'ring-2 ring-pink-400/70 shadow-[0_0_24px_-4px_rgba(236,72,153,0.55)]',
  LEGENDARY: 'ring-2 ring-amber-300/80 shadow-[0_0_28px_-4px_rgba(245,158,11,0.6)]',
};
