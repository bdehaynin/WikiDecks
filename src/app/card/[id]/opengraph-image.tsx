import { ImageResponse } from 'next/og';

import { APP_NAME } from '@/lib/brand';
import { withoutEmptyBrackets } from '@/lib/card-summary';
import { rarityOddsLine } from '@/lib/packs/odds';
import { getShareCard } from '@/lib/server/cards';
import { artDataUrl, SHARE_SKIN, shareFonts } from '@/lib/server/share-image';

export const runtime = 'nodejs';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'A WikiDecks trading card';

/** Beams of light from behind the card, as the page itself shows. */
const RAYS = Array.from({ length: 15 }, (_, index) => {
  const point = (degrees: number) => {
    const angle = (degrees * Math.PI) / 180;
    return `${Math.round(290 + 560 * Math.cos(angle))} ${Math.round(315 + 560 * Math.sin(angle))}`;
  };
  return `M290 315L${point(index * 24)}L${point(index * 24 + 8)}Z`;
}).join('');

const CARD_SHAPE = {
  position: 'absolute',
  left: 112,
  top: 66,
  width: 356,
  height: 498,
  display: 'flex',
  borderWidth: 6,
  borderStyle: 'solid',
  borderRadius: 30,
} as const;

const BEHIND = {
  left: {
    transform: 'rotate(-14deg)',
    background: SHARE_SKIN.RARE.body,
    borderColor: SHARE_SKIN.RARE.frame,
  },
  right: {
    transform: 'rotate(7deg)',
    background: SHARE_SKIN.PC.body,
    borderColor: SHARE_SKIN.PC.frame,
  },
};

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const card = await getShareCard((await params).id);
  const headers = {
    'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
  };

  if (!card) {
    return new ImageResponse(
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#2a3036',
          color: '#f1f5f9',
          fontSize: 64,
          fontWeight: 700,
        }}
      >
        {APP_NAME}
      </div>,
      { ...size, headers },
    );
  }

  const skin = SHARE_SKIN[card.rarity];
  const title = clip(card.displayTitle, 60);
  const summary = clip(withoutEmptyBrackets(card.snippet).replace(/\s+/g, ' ').trim(), 70);
  const odds = rarityOddsLine(card.rarity);
  const [art, logo, fonts] = await Promise.all([
    // Flagged photos stay off previews that unfurl in other apps.
    card.isSensitive ? null : artDataUrl(card.imageUrl),
    artDataUrl('/icons/icon-512.png'),
    shareFonts(title + summary),
  ]);

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        background: '#20262c',
        color: '#f8fafc',
        fontWeight: 500,
      }}
    >
      <svg
        width={1200}
        height={630}
        viewBox="0 0 1200 630"
        style={{ position: 'absolute', left: 0, top: 0 }}
      >
        <defs>
          <radialGradient id="light" cx="290" cy="315" r="560" gradientUnits="userSpaceOnUse">
            <stop offset="0.2" stopColor={skin.frame} stopOpacity="0.75" />
            <stop offset="1" stopColor={skin.frame} stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="290" cy="315" r="560" fill="url(#light)" opacity="0.6" />
        <path d={RAYS} fill="url(#light)" />
      </svg>

      <div style={{ position: 'relative', display: 'flex', width: 540, height: 630 }}>
        {/* Two more cards behind: there is a whole collection to find. */}
        <div style={{ ...CARD_SHAPE, ...BEHIND.left }} />
        <div style={{ ...CARD_SHAPE, ...BEHIND.right }} />
        <div
          style={{
            ...CARD_SHAPE,
            transform: 'rotate(-4deg)',
            flexDirection: 'column',
            overflow: 'hidden',
            background: `linear-gradient(160deg, ${skin.body} 45%, ${skin.frame})`,
            borderColor: skin.frame,
            boxShadow: '0 24px 60px rgba(0,0,0,0.55)',
            color: '#0f172a',
          }}
        >
          <div
            style={{
              height: 290,
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(255,255,255,0.6)',
            }}
          >
            {art ? (
              // eslint-disable-next-line @next/next/no-img-element -- rendered by next/og, not the browser
              <img
                src={art}
                alt=""
                width={344}
                height={290}
                style={{
                  objectFit: 'cover',
                  objectPosition: 'center 28%',
                  width: '100%',
                  height: '100%',
                }}
              />
            ) : (
              <div style={{ display: 'flex', fontSize: 170, fontWeight: 800, color: skin.pill }}>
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
              gap: 8,
              padding: '0 18px',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                fontSize: title.length > 32 ? 25 : 34,
                fontWeight: 800,
                lineHeight: 1.1,
              }}
            >
              {title}
            </div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                fontSize: 21,
                lineHeight: 1.25,
                color: '#1e293b',
              }}
            >
              {summary}
            </div>
          </div>
        </div>
      </div>

      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          paddingRight: 56,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, fontSize: 25 }}>
          <div
            style={{
              display: 'flex',
              background: skin.pill,
              border: `2px solid ${skin.frame}`,
              color: '#ffffff',
              fontWeight: 800,
              padding: '7px 20px',
              borderRadius: 999,
              textTransform: 'uppercase',
              letterSpacing: 2,
            }}
          >
            {card.rarityLabel}
          </div>
          {odds ? <div style={{ display: 'flex', color: '#cbd5e1' }}>{odds}</div> : null}
        </div>
        <div
          style={{
            display: 'flex',
            marginTop: 26,
            fontSize: title.length > 32 ? 50 : title.length > 16 ? 66 : 84,
            fontWeight: 800,
            lineHeight: 1.04,
            letterSpacing: -1,
            wordBreak: 'break-word',
          }}
        >
          {title}
        </div>
        <div style={{ display: 'flex', marginTop: 18, fontSize: 38, color: '#e2e8f0' }}>
          Can you pull this card?
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 52 }}>
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- rendered by next/og, not the browser
            <img src={logo} alt="" width={72} height={72} />
          ) : null}
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', fontSize: 34, fontWeight: 800 }}>{APP_NAME}</div>
            <div style={{ display: 'flex', fontSize: 25, color: '#cbd5e1' }}>
              Collect Wikipedia as trading cards
            </div>
          </div>
        </div>
      </div>
    </div>,
    { ...size, headers, fonts },
  );
}
