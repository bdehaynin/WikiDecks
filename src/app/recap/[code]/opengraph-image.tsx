import { ImageResponse } from 'next/og';

import { APP_NAME } from '@/lib/brand';
import { recapStats, sharedRecapHeading } from '@/lib/season-recap';
import { loadSharedSeasonRecap } from '@/lib/server/season-recap';

export const runtime = 'nodejs';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'A WikiDecks season recap';

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Link preview for a shared recap: the player's season on the story gradient. */
export default async function Image({ params }: { params: Promise<{ code: string }> }) {
  const recap = await loadSharedSeasonRecap((await params).code);
  const headers = {
    'Cache-Control': 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
  };
  const frame = {
    width: '100%',
    height: '100%',
    display: 'flex',
    flexDirection: 'column' as const,
    justifyContent: 'space-between' as const,
    padding: 64,
    color: '#ffffff',
    backgroundImage: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 55%, #d946ef 100%)',
  };

  if (!recap) {
    return new ImageResponse(
      <div style={{ ...frame, alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ display: 'flex', fontSize: 72, fontWeight: 800 }}>{APP_NAME}</div>
      </div>,
      { ...size, headers },
    );
  }

  return new ImageResponse(
    <div style={frame}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div
          style={{
            display: 'flex',
            fontSize: 26,
            fontWeight: 700,
            letterSpacing: 6,
            textTransform: 'uppercase',
            color: 'rgba(255,255,255,0.8)',
          }}
        >
          {`${APP_NAME} · ${recap.year}`}
        </div>
        <div style={{ display: 'flex', fontSize: 76, fontWeight: 800, lineHeight: 1.05 }}>
          {clip(sharedRecapHeading(recap), 40)}
        </div>
        <div style={{ display: 'flex', fontSize: 38, fontWeight: 700, color: '#fde68a' }}>
          {recap.persona.title}
        </div>
        {recap.bestCard ? (
          <div style={{ display: 'flex', fontSize: 32, color: 'rgba(255,255,255,0.9)' }}>
            {`Best pull: ${clip(recap.bestCard.displayTitle, 48)}`}
          </div>
        ) : null}
      </div>
      <div style={{ display: 'flex', gap: 20 }}>
        {recapStats(recap)
          .slice(0, 4)
          .map(([label, value]) => (
            <div
              key={label}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                background: 'rgba(255,255,255,0.14)',
                border: '2px solid rgba(255,255,255,0.3)',
                borderRadius: 24,
                padding: '18px 24px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  fontSize: 22,
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  color: 'rgba(255,255,255,0.75)',
                }}
              >
                {label}
              </div>
              <div style={{ display: 'flex', fontSize: 56, fontWeight: 800 }}>
                {value.toLocaleString('en-US')}
              </div>
            </div>
          ))}
      </div>
    </div>,
    { ...size, headers },
  );
}
