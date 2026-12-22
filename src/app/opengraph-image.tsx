import { ImageResponse } from 'next/og';

import { APP_NAME } from '@/lib/brand';
import type { DisplayCard } from '@/lib/card-types';
import { getLandingCards } from '@/lib/server/cards';
import { artDataUrl, SHARE_SKIN } from '@/lib/server/share-image';

export const runtime = 'nodejs';
// The art comes from Wikimedia, so it is drawn on request (and cached), not during the build.
export const dynamic = 'force-dynamic';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'WikiDecks: collect Wikipedia as trading cards';

/** Left, right, then the front card on top of both. */
const SPOTS = [
  { left: 0, top: 92, turn: -10 },
  { left: 268, top: 92, turn: 10 },
  { left: 134, top: 40, turn: 0 },
];
const CARD = { width: 262, height: 372 };

function ShareCard({ card, art, spot }: { card: DisplayCard; art: string | null; spot: number }) {
  const skin = SHARE_SKIN[card.rarity];
  const { left, top, turn } = SPOTS[spot]!;
  return (
    <div
      style={{
        position: 'absolute',
        left,
        top,
        ...CARD,
        transform: `rotate(${turn}deg)`,
        display: 'flex',
        flexDirection: 'column',
        background: skin.body,
        border: `7px solid ${skin.frame}`,
        borderRadius: 24,
        overflow: 'hidden',
        boxShadow: '0 18px 40px rgba(0,0,0,0.45)',
      }}
    >
      <div
        style={{
          height: 220,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#ffffff',
        }}
      >
        {art ? (
          // eslint-disable-next-line @next/next/no-img-element -- rendered by next/og, not the browser
          <img
            src={art}
            alt=""
            width={CARD.width}
            height={220}
            style={{ objectFit: 'cover', width: '100%', height: '100%' }}
          />
        ) : (
          <div style={{ display: 'flex', fontSize: 110, fontWeight: 700, color: skin.frame }}>
            {card.displayTitle.slice(0, 1).toUpperCase()}
          </div>
        )}
      </div>
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          padding: '0 12px',
        }}
      >
        <div
          style={{
            display: 'flex',
            textAlign: 'center',
            fontSize: card.displayTitle.length > 16 ? 23 : 28,
            lineHeight: 1.1,
            color: '#0f172a',
          }}
        >
          {card.displayTitle}
        </div>
        <div
          style={{
            display: 'flex',
            background: skin.pill,
            color: '#ffffff',
            fontSize: 16,
            padding: '5px 14px',
            borderRadius: 999,
          }}
        >
          {card.rarityLabel}
        </div>
      </div>
    </div>
  );
}

/** One card per colour, short names first choice, so the preview shows the range. */
function pickCards(cards: readonly DisplayCard[]): DisplayCard[] {
  const picked = new Map<string, DisplayCard>();
  for (const card of cards) {
    if (card.isSensitive || !card.imageUrl || card.displayTitle.length > 22) continue;
    if (!picked.has(card.rarity)) picked.set(card.rarity, card);
  }
  const front = picked.get('LEGENDARY');
  const others = [...picked.values()].filter((card) => card !== front);
  return [...others.slice(0, front ? 2 : 3), ...(front ? [front] : [])];
}

/** The picture shown when a link to the site (not to one card) is shared. */
export default async function Image() {
  const { carousel, features } = await getLandingCards();
  const cards = pickCards([...carousel, ...features]);
  const [logo, ...art] = await Promise.all([
    artDataUrl('/icons/icon-512.png'),
    ...cards.map((card) => artDataUrl(card.imageUrl)),
  ]);

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        background: '#2a3036',
        color: '#f1f5f9',
        padding: '0 56px 0 72px',
      }}
    >
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 26 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- rendered by next/og, not the browser
            <img src={logo} alt="" width={84} height={84} />
          ) : null}
          <div style={{ display: 'flex', fontSize: 60, fontWeight: 700 }}>{APP_NAME}</div>
        </div>
        <div style={{ display: 'flex', fontSize: 50, lineHeight: 1.15, maxWidth: 500 }}>
          Collect Wikipedia as trading cards
        </div>
        <div style={{ display: 'flex', fontSize: 27, color: '#b6c2cf' }}>
          Open packs, trade and battle
        </div>
      </div>
      <div style={{ position: 'relative', display: 'flex', width: 530, height: 480 }}>
        {cards.map((card, index) => (
          <ShareCard
            key={card.id}
            card={card}
            art={art[index] ?? null}
            spot={cards.length === 3 ? index : 2}
          />
        ))}
      </div>
    </div>,
    {
      ...size,
      headers: {
        'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
      },
    },
  );
}
