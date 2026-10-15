/**
 * components/cards/card-variants.tsx
 * ---------------------------------------------------------------------------
 * Named variant pipelines: `FullArtCard` and `ShinyCard`.
 *
 * Both are thin presets over `WikiCard` - the treatment rendering lives in
 * exactly one place (`wiki-card.tsx`), so the face cannot drift between the
 * grid, the reveal and the details modal. Each wrapper forces its flag on
 * while preserving the other (a pull can be both full-art *and* shiny).
 */

import { WikiCard } from '../wiki-card';
import type { CardVariant } from '@/lib/cards/variants';
import type { DisplayCard } from '@/lib/card-types';

interface VariantCardProps {
  card: DisplayCard;
  interactive?: boolean;
  className?: string;
  revealDelayMs?: number;
  action?: React.ReactNode;
  onSelect?: (card: DisplayCard) => void;
  /** Extra treatment to compose (e.g. a shiny flag on a full-art face). */
  variant?: CardVariant;
  /** Pocket-style 3D tilt; forwarded to `WikiCard` (defaults off). */
  tilt?: boolean;
}

/** Full-bleed artwork with scrim-backed typography. */
export function FullArtCard({ variant, card, ...rest }: VariantCardProps) {
  return (
    <WikiCard
      card={card}
      {...rest}
      variant={{ isFullArt: true, isShiny: variant?.isShiny ?? card.variant?.isShiny ?? false }}
    />
  );
}

/** Inverted-palette artwork with an animated foil sweep. */
export function ShinyCard({ variant, card, ...rest }: VariantCardProps) {
  return (
    <WikiCard
      card={card}
      {...rest}
      variant={{ isFullArt: variant?.isFullArt ?? card.variant?.isFullArt ?? false, isShiny: true }}
    />
  );
}
