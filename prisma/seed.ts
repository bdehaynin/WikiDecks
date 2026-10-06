/**
 * prisma/seed.ts
 * ---------------------------------------------------------------------------
 * Builds the card catalogue from live Wikipedia data, then creates a small
 * demo account so the UI has something to show.
 *
 *   npm run db:seed
 *
 * ## Why cards are generated offline
 *
 * Each card costs two Wikimedia API requests. Doing that during a request
 * would make pages slow and hammer the upstream APIs. Instead the catalogue is
 * built once, here, and every read path in the app hits the database.
 * Re-running the seed refreshes stats in place (the `wikiTitle` unique key makes
 * it an upsert) without disturbing players' collections.
 *
 * ## Note on `server-only`
 *
 * This script deliberately imports `@/lib/wikipedia` and `@/lib/prisma` rather
 * than `@/lib/server/cards`: those modules carry the `server-only` marker,
 * which throws when loaded outside the Next.js RSC environment.
 */

import 'dotenv/config';

import { CARD_POOL } from '../src/lib/card-pool';
import { prisma } from '../src/lib/prisma';
import { getCardProfiles, type CardProfile } from '../src/lib/wikipedia';
import { rarityRank } from '../src/lib/scoring';

const DEMO_USER = {
  username: 'demo_wiki_master',
  email: 'demo@wiki-masters.local',
  bio: 'Playing the demo account. Cards are generated from real English Wikipedia articles.',
  coins: 5000,
} as const;

const DEMO_GUILD = {
  name: 'The Footnotes',
  description: 'We cite our sources. Every DEF stat in this guild is above 150.',
} as const;

/** How many of the best cards the demo account starts with. */
const DEMO_CARD_COUNT = 12;

async function generateCatalogue(): Promise<CardProfile[]> {
  process.stdout.write(`Fetching live metrics for ${CARD_POOL.length} articles…\n`);

  const profiles = await getCardProfiles(CARD_POOL);
  const valid = profiles.filter((profile): profile is CardProfile => profile !== null);
  const skipped = profiles.length - valid.length;

  process.stdout.write(
    `  resolved ${valid.length}/${CARD_POOL.length}` +
      (skipped > 0 ? ` (${skipped} skipped)` : '') +
      '\n',
  );

  return valid;
}

async function persistCards(profiles: readonly CardProfile[]): Promise<string[]> {
  const ids: string[] = [];

  for (const profile of profiles) {
    const card = await prisma.card.upsert({
      where: { wikiTitle: profile.wikiTitle },
      create: {
        wikiTitle: profile.wikiTitle,
        displayTitle: profile.displayTitle,
        snippet: profile.description,
        imageUrl: profile.thumbnailUrl ?? profile.imageUrl,
        rarity: profile.rarity,
        atk: profile.atk,
        def: profile.def,
        pageviews: profile.pageviews,
        categories: profile.categories,
        wikibaseItem: profile.wikibaseItem,
        pageUrl: profile.pageUrl,
        defAt: new Date(),
      },
      update: {
        displayTitle: profile.displayTitle,
        snippet: profile.description,
        imageUrl: profile.thumbnailUrl ?? profile.imageUrl,
        rarity: profile.rarity,
        atk: profile.atk,
        def: profile.def,
        pageviews: profile.pageviews,
        categories: profile.categories,
        wikibaseItem: profile.wikibaseItem,
        pageUrl: profile.pageUrl,
        defAt: new Date(),
      },
      select: { id: true },
    });
    ids.push(card.id);
  }

  return ids;
}

async function createDemoUser(): Promise<string> {
  const user = await prisma.user.upsert({
    where: { username: DEMO_USER.username },
    create: DEMO_USER,
    update: { coins: DEMO_USER.coins, bio: DEMO_USER.bio },
    select: { id: true },
  });
  return user.id;
}

async function createDemoGuild(userId: string): Promise<void> {
  const guild = await prisma.guild.upsert({
    where: { name: DEMO_GUILD.name },
    create: { ...DEMO_GUILD, leaderId: userId },
    update: { description: DEMO_GUILD.description },
    select: { id: true },
  });

  await prisma.guildMember.upsert({
    where: { guildId_userId: { guildId: guild.id, userId } },
    create: { guildId: guild.id, userId, role: 'LEADER' },
    update: { role: 'LEADER' },
  });
}

/**
 * Give the demo account the strongest cards, so `/collection` looks like a real
 * mid-game collection rather than a wall of commons.
 */
async function grantDemoCollection(userId: string): Promise<void> {
  const cards = await prisma.card.findMany({
    orderBy: [{ rarity: 'desc' }, { pageviews: 'desc' }],
    take: DEMO_CARD_COUNT,
    select: { id: true },
  });

  if (cards.length === 0) return;

  await prisma.userCard.createMany({
    data: cards.map((card, index) => ({
      userId,
      cardId: card.id,
      // Mark the two best as favourites so the favourites filter has results.
      isFavorite: index < 2,
    })),
    skipDuplicates: true,
  });
}

/** One live listing, so the auction schema is exercised by the seed. */
async function createDemoAuction(userId: string): Promise<void> {
  const existing = await prisma.auction.findFirst({
    where: { sellerId: userId, status: 'ACTIVE' },
  });
  if (existing) return;

  const userCard = await prisma.userCard.findFirst({ where: { userId }, select: { id: true } });
  if (!userCard) return;

  await prisma.auction.create({
    data: {
      userCardId: userCard.id,
      sellerId: userId,
      currentBid: 120,
      minBid: 100,
      expiresAt: new Date(Date.now() + 3 * 86_400_000),
    },
  });
}

function printSummary(profiles: readonly CardProfile[]): void {
  const byRarity = new Map<string, number>();
  for (const profile of profiles) {
    byRarity.set(profile.rarity, (byRarity.get(profile.rarity) ?? 0) + 1);
  }

  const sorted = [...byRarity.entries()].sort(
    (a, b) => rarityRank(b[0] as never) - rarityRank(a[0] as never),
  );

  process.stdout.write('\nCatalogue by rarity:\n');
  for (const [rarity, count] of sorted) {
    process.stdout.write(`  ${rarity.padEnd(12)} ${String(count).padStart(3)}\n`);
  }

  const totalViews = profiles.reduce((sum, profile) => sum + profile.pageviews, 0);
  process.stdout.write(
    `\n  ${profiles.length} cards · ${totalViews.toLocaleString('en-US')} total 30-day views\n`,
  );

  const best = [...profiles].sort((a, b) => b.power - a.power).slice(0, 5);
  process.stdout.write('\nStrongest cards:\n');
  for (const profile of best) {
    process.stdout.write(
      `  ${profile.wikiTitle.padEnd(34)} ${String(profile.atk).padStart(4)} ATK  ` +
        `${String(profile.def).padStart(4)} DEF  ${profile.rarity}\n`,
    );
  }
}

async function main(): Promise<void> {
  const profiles = await generateCatalogue();

  if (profiles.length === 0) {
    throw new Error(
      'No cards could be generated. Check that WIKIMEDIA_USER_AGENT is set and the network is reachable.',
    );
  }

  await persistCards(profiles);
  printSummary(profiles);

  const userId = await createDemoUser();
  await createDemoGuild(userId);
  await grantDemoCollection(userId);
  await createDemoAuction(userId);

  process.stdout.write(`\nDemo account ready: ${DEMO_USER.username} (${DEMO_USER.coins} coins)\n`);
  process.stdout.write('Done. Run `npm run dev` and open http://localhost:3000\n');
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error: unknown) => {
    process.stderr.write(
      `\nSeed failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    await prisma.$disconnect();
    process.exitCode = 1;
  });
