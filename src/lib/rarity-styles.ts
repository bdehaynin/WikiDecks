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
 * The colours mirror the `rarityPalette` in `tailwind.config.ts`. The card
 * face itself (`wiki-card.tsx`) carries its own pastel skins; these tokens
 * serve badges, chips, pickers and filter lists across the app.
 */

import type { RarityTier } from './scoring';

export interface RarityColors {
  base: string;
  glow: string;
}

export const RARITY_COLORS: Record<RarityTier, RarityColors> = {
  COMMON: { base: '#64748b', glow: 'rgba(100, 116, 139, 0.35)' },
  PC: { base: '#10b981', glow: 'rgba(16, 185, 129, 0.35)' },
  RARE: { base: '#3b82f6', glow: 'rgba(59, 130, 246, 0.4)' },
  SUPER_RARE: { base: '#8b5cf6', glow: 'rgba(139, 92, 246, 0.45)' },
  ULTRA_RARE: { base: '#ec4899', glow: 'rgba(236, 72, 153, 0.5)' },
  LEGENDARY: { base: '#f59e0b', glow: 'rgba(245, 158, 11, 0.55)' },
  LEGENDARY_PLUS: { base: '#ff2d55', glow: 'rgba(255, 45, 85, 0.6)' },
};

/** Text colour for the tier name. */
export const RARITY_TEXT: Record<RarityTier, string> = {
  COMMON: 'text-rarity-common',
  PC: 'text-rarity-pc',
  RARE: 'text-rarity-rare',
  SUPER_RARE: 'text-rarity-super-rare',
  ULTRA_RARE: 'text-rarity-ultra-rare',
  LEGENDARY: 'text-rarity-legendary',
  LEGENDARY_PLUS: 'text-rarity-legendary-plus',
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
  LEGENDARY_PLUS:
    'bg-rarity-legendary-plus/15 text-rarity-legendary-plus ring-1 ring-inset ring-rarity-legendary-plus/40',
};

/**
 * Inline CSS custom properties consumed by `.card-frame` in `globals.css` to
 * tint the border and inner glow. Passed via `style` rather than Tailwind
 * arbitrary properties because the values contain commas.
 */
export function rarityStyle(rarity: RarityTier): Record<string, string> {
  const colors = RARITY_COLORS[rarity];
  return { '--rarity': colors.base, '--rarity-glow': colors.glow };
}

/**
 * Holographic border accents per tier, applied when `hasHolographicBorder`
 * (see `lib/cards/variants.ts`) holds. Literal strings so the Tailwind
 * scanner generates them; the animated shimmer sweep itself lives on the
 * `holo-border` overlay in `wiki-card.tsx`. Lower tiers map to empty (the
 * gate never applies them — the map stays total over the enum).
 */
export const HOLO_BORDER: Record<RarityTier, string> = {
  COMMON: '',
  PC: '',
  RARE: '',
  SUPER_RARE: 'ring-2 ring-violet-400/70 shadow-[0_0_24px_-4px_rgba(139,92,246,0.55)]',
  ULTRA_RARE: 'ring-2 ring-pink-400/70 shadow-[0_0_24px_-4px_rgba(236,72,153,0.55)]',
  LEGENDARY: 'ring-2 ring-amber-300/80 shadow-[0_0_28px_-4px_rgba(245,158,11,0.6)]',
  LEGENDARY_PLUS: 'ring-2 ring-rose-400/80 shadow-[0_0_28px_-4px_rgba(255,45,85,0.65)]',
};
