import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { ImageResponse } from 'next/og';

import { APP_NAME } from '@/lib/brand';
import { formatNumber } from '@/lib/format';
import type { RarityTier } from '@/lib/scoring';
import { getShareCard } from '@/lib/server/cards';

export const runtime = 'nodejs';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'A WikiDecks trading card';

/** Mirrors the card skins in `components/wiki-card.tsx` (body, frame, pill). */
const SKIN: Record<RarityTier, { body: string; frame: string; pill: string }> = {
  COMMON: { body: '#c8ecd6', frame: '#4fae7c', pill: '#0b6b43' },
  PC: { body: '#cfe4fa', frame: '#5ea2e8', pill: '#175aae' },
  RARE: { body: '#ddd5fa', frame: '#9a7ff0', pill: '#4f33d8' },
  SUPER_RARE: { body: '#f9cde8', frame: '#ec7fbf', pill: '#b31e73' },
  ULTRA_RARE: { body: '#ffe3ae', frame: '#eda72e', pill: '#8a5600' },
  LEGENDARY: { body: '#ffdd94', frame: '#e29a12', pill: '#7c5200' },
};

const ART_TIMEOUT_MS = 4_000;
const ART_TYPES = ['image/png', 'image/jpeg', 'image/gif'];

/**
 * Card art as a data URL, or null. Fetched here (with a timeout and a type
 * check) rather than by the renderer, so a slow or unsupported image gives
 * a card without art instead of a failed preview.
 */
async function artDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    if (url.startsWith('/')) {
      const file = path.join(process.cwd(), 'public', path.normalize(url.split('?')[0]!));
      if (!file.startsWith(path.join(process.cwd(), 'public'))) return null;
      const ext = path.extname(file).toLowerCase();
      const type =
        ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : null;
      if (!type) return null;
      return `data:${type};base64,${(await readFile(file)).toString('base64')}`;
    }
    if (!url.startsWith('https://')) return null;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(ART_TIMEOUT_MS),
      headers: { 'User-Agent': `${APP_NAME}/1.0 (share preview)` },
    });
    const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    if (!response.ok || !ART_TYPES.includes(type)) return null;
    return `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`;
  } catch {
    return null;
  }
}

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

  const skin = SKIN[card.rarity];
  // Flagged photos stay off previews that unfurl in other apps.
  const art = card.isSensitive ? null : await artDataUrl(card.imageUrl);
  const stats: Array<[string, number]> = [
    ['ATK', card.atk],
    ['DEF', card.def],
    ['POWER', card.power],
  ];

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        background: skin.body,
        border: `16px solid ${skin.frame}`,
        padding: 40,
        gap: 44,
        color: '#0f172a',
      }}
    >
      <div
        style={{
          width: 430,
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 24,
          border: `6px solid ${skin.frame}`,
          background: '#ffffff',
          overflow: 'hidden',
        }}
      >
        {art ? (
          // eslint-disable-next-line @next/next/no-img-element -- rendered by next/og, not the browser
          <img
            src={art}
            alt=""
            width={430}
            height={518}
            style={{ objectFit: 'cover', width: '100%', height: '100%' }}
          />
        ) : (
          <div style={{ display: 'flex', fontSize: 120, fontWeight: 700, color: skin.frame }}>
            {card.displayTitle.slice(0, 1).toUpperCase()}
          </div>
        )}
      </div>
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div style={{ display: 'flex' }}>
            <div
              style={{
                display: 'flex',
                background: skin.pill,
                color: '#ffffff',
                fontSize: 26,
                fontWeight: 700,
                padding: '8px 22px',
                borderRadius: 999,
                textTransform: 'uppercase',
                letterSpacing: 2,
              }}
            >
              {card.rarityLabel}
            </div>
          </div>
          <div
            style={{
              display: 'flex',
              fontSize: card.displayTitle.length > 28 ? 54 : 68,
              fontWeight: 800,
              lineHeight: 1.08,
            }}
          >
            {clip(card.displayTitle, 70)}
          </div>
          <div style={{ display: 'flex', fontSize: 24, lineHeight: 1.35, color: '#334155' }}>
            {clip(card.snippet.replace(/\s+/g, ' ').trim(), 150)}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <div style={{ display: 'flex', gap: 16 }}>
            {stats.map(([label, value]) => (
              <div
                key={label}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  background: 'rgba(255,255,255,0.7)',
                  border: `3px solid ${skin.frame}`,
                  borderRadius: 16,
                  padding: '10px 22px',
                }}
              >
                <div style={{ display: 'flex', fontSize: 20, fontWeight: 700, color: '#475569' }}>
                  {label}
                </div>
                <div style={{ display: 'flex', fontSize: 40, fontWeight: 800 }}>
                  {formatNumber(value)}
                </div>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', fontSize: 24, fontWeight: 700, color: '#334155' }}>
            {APP_NAME} · Collect Wikipedia as trading cards
          </div>
        </div>
      </div>
    </div>,
    { ...size, headers },
  );
}
