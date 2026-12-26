import Link from 'next/link';
import { notFound } from 'next/navigation';

import { RecapSlides } from '@/components/season-recap-story';
import { SharedRecap } from '@/components/shared-recap';
import type { DisplayCard } from '@/lib/card-types';
import { buildSeasonRecap } from '@/lib/season-recap';

/**
 * app/dev/recap/page.tsx
 * ---------------------------------------------------------------------------
 * Playground for the season recap with sample numbers, so a Preview (whose
 * database has no real player's year) can show the story and the shared
 * page. `?view=shared` shows the page a visitor opens from a shared link;
 * `?signedIn=1` shows it to a signed-in player. Not linked anywhere, and
 * the production site answers with the 404 page.
 */

const card = (fields: Partial<DisplayCard> & Pick<DisplayCard, 'id' | 'displayTitle'>) =>
  ({
    wikiTitle: fields.displayTitle,
    snippet: '',
    imageUrl: null,
    rarity: 'LEGENDARY',
    rarityLabel: 'Legendary',
    raritySlug: 'legendary',
    atk: 10000,
    def: 8406,
    power: 18406,
    pageviews: 250000,
    categories: [],
    pageUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(fields.displayTitle)}`,
    isFavorite: false,
    acquiredAt: '2026-11-02T10:00:00.000Z',
    degraded: [],
    ...fields,
  }) as DisplayCard;

const recap = buildSeasonRecap({
  year: 2026,
  username: 'MC_Smooth',
  cardsCollected: 548,
  uniqueOwned: 496,
  battlesWon: 3,
  tradesCompleted: 2,
  auctionsSold: 1,
  worldFirsts: 228,
  categories: Array.from({ length: 12 }, () => '1980s cars'),
  firstCard: card({
    id: 'demo-first',
    displayTitle: 'Mount Fuji',
    snippet: 'Active stratovolcano in Japan',
    rarity: 'ULTRA_RARE',
    rarityLabel: 'Ultra Rare',
    raritySlug: 'ultra-rare',
    atk: 4200,
    def: 3900,
    power: 8100,
    imageUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f8/View_of_Mount_Fuji_from_%C5%8Cwakudani_20211202.jpg/330px-View_of_Mount_Fuji_from_%C5%8Cwakudani_20211202.jpg',
  }),
  bestCard: card({
    id: 'demo-best',
    displayTitle: 'United States',
    snippet: 'Country primarily in North America',
    imageUrl:
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/96/Flag_of_the_United_States_%28DDD-F-416E_specifications%29.svg/330px-Flag_of_the_United_States_%28DDD-F-416E_specifications%29.svg.png',
  }),
  joinedAt: '2026-11-02T10:00:00.000Z',
});

type Props = { searchParams: Promise<{ view?: string; signedIn?: string }> };

export default async function RecapDevPage({ searchParams }: Props) {
  if (process.env.VERCEL_ENV === 'production') notFound();
  const { view, signedIn } = await searchParams;
  return (
    <div className="space-y-4 py-2 sm:py-6">
      <p className="text-center text-xs text-ink-muted">
        Sample season ·{' '}
        <Link href="/dev/recap" className="underline">
          story
        </Link>{' '}
        ·{' '}
        <Link href="/dev/recap?view=shared" className="underline">
          shared page
        </Link>
      </p>
      {view === 'shared' ? (
        <SharedRecap recap={recap} signedIn={signedIn === '1'} />
      ) : (
        <RecapSlides recap={recap} />
      )}
    </div>
  );
}
