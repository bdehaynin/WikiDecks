import { SELLER } from '@/lib/legal';
import { PRODUCTION_ORIGIN } from '@/lib/site';

/** An email to the publisher that already says which card is wrong; null without an address. */
export function reportCardHref(card: { id: string; displayTitle: string }): string | null {
  if (!SELLER.contactEmail) return null;
  const subject = encodeURIComponent(`Report a card: ${card.displayTitle}`);
  const body = encodeURIComponent(
    `Card: ${card.displayTitle}\nLink: ${PRODUCTION_ORIGIN}/card/${card.id}\n\nWhat is wrong:\n`,
  );
  return `mailto:${SELLER.contactEmail}?subject=${subject}&body=${body}`;
}
