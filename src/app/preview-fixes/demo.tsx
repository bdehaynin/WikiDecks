'use client';

/* Throwaway preview of PR 249 with real card data. Not for merging. */
import { useState } from 'react';

import { CardDetailsModal } from '@/components/cards/card-details-modal';
import { ContestPrizePackStrip } from '@/components/contest-prize-pack';
import { ThemeContest } from '@/components/weekly-contest';
import type { DisplayCard } from '@/lib/card-types';
import type { WeeklyContestBoard } from '@/lib/api-client';
import { RARITY_LABELS, RARITY_SLUGS, computePower, type RarityTier } from '@/lib/scoring';

function card(
  id: string,
  title: string,
  snippet: string,
  imageUrl: string,
  rarity: RarityTier,
  atk: number,
  def: number,
  extract?: string,
): DisplayCard {
  return {
    id,
    wikiTitle: title,
    displayTitle: title,
    snippet,
    extract,
    imageUrl,
    rarity,
    rarityLabel: RARITY_LABELS[rarity],
    raritySlug: RARITY_SLUGS[rarity],
    qScore: 50,
    atk,
    def,
    power: computePower(atk, def, rarity),
    pageviews: 1000,
    categories: [],
    pageUrl: `https://en.wikipedia.org/wiki/${title.replace(/ /g, '_')}`,
    isFavorite: false,
    acquiredAt: '2026-12-21T00:43:00.000Z',
    degraded: [],
    isSensitive: false,
  };
}

const SHARON = card(
  'cmx7ci7k305f6sv3q1bn869z5',
  'Sharon Carter',
  'Comics character',
  'https://upload.wikimedia.org/wikipedia/en/8/82/Sharon_Carter_%28Marvel_Comics_character%29.png',
  'SUPER_RARE',
  6614,
  6440,
  'Sharon Carter is a character appearing in American comic books published by Marvel Comics. Created by Stan Lee, Jack Kirby, and Dick Ayers, the character first appeared in Tales of Suspense #75. Sharon Carter is a secret agent and an ex-field agent of S.H.I.E.L.D. under Nick Fury. She is the main love interest of the superhero Captain America / Steve Rogers.',
);

const PRIZE = [
  card(
    'cmwkxo8ig0046se2c2teqqjqg',
    'Charles III',
    'King of the United Kingdom since 2022',
    'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ac/King_Charles_III_%28July_2023%29.jpg/330px-King_Charles_III_%28July_2023%29.jpg',
    'LEGENDARY',
    10000,
    9530,
  ),
  card(
    'cmwkybudf02vpse2c7ip1z1ge',
    'Sukhoi Su-57',
    'Russian stealth multirole fighter aircraft',
    'https://upload.wikimedia.org/wikipedia/commons/thumb/0/0e/Sukhoi_Design_Bureau%2C_054%2C_Sukhoi_T-50_%28Su-57_prototype%29_%2849581303977%29.jpg/330px-Sukhoi_Design_Bureau%2C_054%2C_Sukhoi_T-50_%28Su-57_prototype%29_%2849581303977%29.jpg',
    'ULTRA_RARE',
    9000,
    5086,
  ),
  card(
    'cmx0mo5uz05ryt00i6ubvvvhw',
    'Adobe Creative Cloud',
    'Subscription-based offering from Adobe Inc.',
    'https://upload.wikimedia.org/wikipedia/commons/thumb/4/4c/Adobe_Creative_Cloud_rainbow_icon.svg/330px-Adobe_Creative_Cloud_rainbow_icon.svg.png',
    'SUPER_RARE',
    6979,
    8744,
  ),
  card(
    'cmx7cd7g904dgsv3qopvvcbqe',
    'Joint Strike Fighter program',
    'Attack aircraft development program',
    'https://upload.wikimedia.org/wikipedia/commons/thumb/e/e0/X-32_X-35_Edwards.jpg/330px-X-32_X-35_Edwards.jpg',
    'SUPER_RARE',
    6630,
    3512,
  ),
  card(
    'cmxpk3n9h0301qd3qcq3bb8kb',
    'History of virology',
    'History of the study of viruses',
    'https://upload.wikimedia.org/wikipedia/commons/thumb/4/47/TobaccoMosaicVirus.jpg/330px-TobaccoMosaicVirus.jpg',
    'RARE',
    5681,
    9562,
  ),
];

const row = (rank: number, username: string, score: number) => ({
  rank,
  userId: username,
  username,
  avatar: null,
  avatarCard: null,
  score,
  cards: score,
});

const CONTEST: WeeklyContestBoard = {
  weekKey: '2026-12-21',
  theme: {
    slug: 'science-technology',
    name: 'Science & Technology',
    blurb: 'Machines, labs and big ideas.',
    kind: 'pack',
  },
  next: { slug: 'wikipedia-trends', name: 'Trends', blurb: '', kind: 'trending' },
  weekEnd: '2026-12-28T00:00:00.000Z',
  endsInMs: 6 * 86_400_000,
  totalPlayers: 2,
  trendingCards: null,
  players: [row(1, 'Patron', 12), row(2, 'Ada', 4)],
  me: null,
  lastWeek: {
    weekKey: '2026-12-14',
    themeName: 'History & Society',
    rank: 1,
    score: 41,
    coins: 500,
    proPack: null,
    prizeCards: PRIZE,
  },
};

const SEALED: WeeklyContestBoard = {
  ...CONTEST,
  lastWeek: {
    weekKey: '2026-12-21',
    themeName: 'Science & Technology',
    rank: 1,
    score: 41,
    coins: 500,
    proPack: { resultId: 'demo', opened: false },
    prizeCards: [],
  },
};

export function PreviewFixesDemo({ show }: { show: string }) {
  const [open, setOpen] = useState(true);
  if (show === 'modal') {
    return open ? (
      <CardDetailsModal
        card={SHARON}
        owner={{
          userCardId: 'demo',
          inAuction: false,
          isFavorite: false,
          lockReason: 'Active battle',
        }}
        isPro={false}
        onClose={() => setOpen(false)}
        onChanged={() => {}}
      />
    ) : null;
  }
  if (show === 'strip') {
    return (
      <div className="mx-auto max-w-xl space-y-3 p-4">
        <ContestPrizePackStrip
          pack={{
            resultId: 'demo',
            weekKey: '2026-12-21',
            themeName: 'Science & Technology',
            rank: 1,
          }}
          onOpened={() => {}}
        />
        <div className="flex h-72 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--stage-bg)] text-sm text-ink-muted">
          (the packs carousel, unchanged)
        </div>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-xl p-4">
      <ThemeContest
        contest={show === 'sealed' ? SEALED : CONTEST}
        selfId="Patron"
        scope="everyone"
        friendIds={new Set()}
      />
    </div>
  );
}
