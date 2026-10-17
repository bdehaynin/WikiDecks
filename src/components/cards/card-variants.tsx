import { WikiCard } from '../wiki-card';
import type { DisplayCard } from '@/lib/card-types';

interface VariantCardProps {
  card: DisplayCard;
  interactive?: boolean;
  className?: string;
  revealDelayMs?: number;
  action?: React.ReactNode;
  onSelect?: (card: DisplayCard) => void;
}

/** Inverted-palette artwork with an animated foil sweep. */
export function ShinyCard({ card, ...rest }: VariantCardProps) {
  return <WikiCard card={card} {...rest} variant={{ isFullArt: false, isShiny: true }} />;
}
