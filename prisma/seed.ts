/**
 * prisma/seed.ts
 * ---------------------------------------------------------------------------
 * Builds the card catalogue from live Wikipedia data, then creates a demo
 * account so the UI has something to show.
 *
 *   npm run db:seed
 *
 * Set `SEED_CARDS_ONLY=1` to refresh just the catalogue (plus the
 * achievement definitions) without touching the demo account — the safe
 * mode for a database that already holds real players.
 *
 * ## Why cards are generated offline
 *
 * Each card costs two Wikimedia API requests (plus one cached file-category
 * lookup when it shows Wikipedia-sourced art). Doing that during a request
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
 *
 * ## The demo account
 *
 * `SEED_DEMO_PASSWORD` (default `wikidecks-demo`) is hashed with the same
 * scrypt implementation the sign-in flow uses, so the seeded account can
 * actually log in and exercise the authenticated routes. A fixed default is
 * acceptable *only* because this is local development data; the seed refuses
 * to run against a database that already holds real users unless
 * `SEED_DEMO_PASSWORD` is set explicitly.
 */

import 'dotenv/config';

import { CARD_POOL } from '../src/lib/card-pool';
import { SEED_TITLES } from '../src/lib/seed-titles';
import { isSensitiveArticle } from '../src/lib/sensitivity';
import { prisma } from '../src/lib/prisma';
import { getImageFileCategories, type CardProfile } from '../src/lib/wikipedia';
import { getEnvironmentCardProfiles as getCardProfiles } from '../src/lib/server/environment-card-profiles';
import { rarityRank } from '../src/lib/scoring';
import { categoryPopularity, primaryCategoryFor } from '../src/lib/categories/popular';
import { resolvePrimarySet } from '../src/lib/categories/navbox';
import { ACHIEVEMENTS } from '../src/lib/achievements';
import { hashPassword } from '../src/lib/auth/password';

/**
 * The 200+ articles seeded into the catalogue (see `src/lib/seed-titles.ts`
 * for the list, curated per domain).
 *
 * Chosen to span every rarity tier rather than to be the most-read pages:
 * a starter catalogue where everything is Legendary makes the rarity ladder
 * meaningless and hides balance problems until production. Mega-traffic
 * articles become Legendary/Ultra Rare through the readership formula,
 * mid-traffic staples land Rare/Super Rare, and niche-but-evergreen topics
 * anchor Common/PC. QCMs need no seeding: battle quizzes are generated from
 * each card's stored article data at play time and cached per process.
 */

const DEMO_USER = {
  username: 'demo_wiki_master',
  email: 'demo@wikidecks.local',
  bio: 'Playing the demo account. Cards are generated from real English Wikipedia articles.',
  coins: 5000,
} as const;

const DEFAULT_DEMO_PASSWORD = 'wikidecks-demo';

const DEMO_GUILD = {
  name: 'The Footnotes',
  tag: 'FOOT',
  description: 'We cite our sources. Every DEF stat in this guild is above 150.',
} as const;

/** How many of the best cards the demo account starts with. */
const DEMO_CARD_COUNT = 12;

/**
 * Titles to try if one of `SEED_TITLES` is unavailable, so a single renamed
 * article cannot fail the whole seed.
 */
const FALLBACK_TITLES: readonly string[] = CARD_POOL;

async function generateCatalogue(): Promise<CardProfile[]> {
  const requested = [...SEED_TITLES];
  process.stdout.write(`Fetching live metrics for ${requested.length} articles…\n`);

  const profiles = await getCardProfiles(requested);
  const valid = profiles.filter((profile): profile is CardProfile => profile !== null);

  const missing = requested.filter((_, index) => profiles[index] === null);

  if (valid.length === 0) {
    // Every title failed. Fall back to the wider pool so a bad seed list is
    // still recoverable without editing this file.
    process.stdout.write(
      `  none of the seed titles resolved; falling back to ${FALLBACK_TITLES.length} pool articles…\n`,
    );
    const fallback = await getCardProfiles(FALLBACK_TITLES);
    return fallback.filter((profile): profile is CardProfile => profile !== null);
  }

  if (missing.length > 0) {
    process.stdout.write(`  unavailable: ${missing.join(', ')}\n`);
  }

  process.stdout.write(`  resolved ${valid.length}/${requested.length}\n`);

  return valid;
}

async function persistCards(profiles: readonly CardProfile[]): Promise<void> {
  // One popularity map for the whole batch, so every card's primary
  // category is ranked against the same totals the sets builder would
  // derive from this catalogue. Re-seeds recompute identically.
  const popularity = categoryPopularity(
    profiles.map((profile) => ({ categories: profile.categories, pageviews: profile.pageviews })),
  );
  // Batch pageviews keyed by canonical title for navbox scoring.
  const batchPageviews = new Map(
    profiles.map((profile) => [profile.wikiTitle, profile.pageviews] as const),
  );

  for (const profile of profiles) {
    // Navbox sets first (curated "v-t-e" groupings beat raw categories);
    // the category resolver is the fallback when no clean navbox exists.
    // A null assignment leaves any previously stored value alone rather
    // than blanking a good set with a bad fetch.
    const resolved = await resolvePrimarySet(
      {
        wikiTitle: profile.wikiTitle,
        categories: profile.categories,
        pageviews: profile.pageviews,
      },
      batchPageviews,
      popularity,
    );
    const primaryCategory = resolved.name ?? primaryCategoryFor(profile.categories, popularity);
    // Moderation flag from live metadata (title, description, categories)
    // plus the image's file-page categories when the card shows
    // Wikipedia-sourced art: either source flags the card (logical OR).
    // Recomputed on every re-seed so newly sensitive topics get flagged.
    // The file lookup degrades to [] on failure and never blocks the seed.
    const fileCategories = await getImageFileCategories(profile);
    const isSensitive = isSensitiveArticle({
      wikiTitle: profile.wikiTitle,
      description: profile.description,
      categories: profile.categories,
      fileCategories,
      extract: profile.extract,
    });
    await prisma.card.upsert({
      where: { wikiTitle: profile.wikiTitle },
      create: {
        wikiTitle: profile.wikiTitle,
        displayTitle: profile.displayTitle,
        snippet: profile.description,
        extract: profile.extract,
        imageUrl: profile.thumbnailUrl ?? profile.imageUrl,
        // Legal override from ARTWORK_OVERRIDES (resolved in wikipedia.ts).
        // Persisted so rendering never needs the map at read time.
        customImageUrl: profile.customImageUrl,
        isCustomArtwork: profile.isCustomArtwork,
        isSensitive,
        rarity: profile.rarity,
        articleBytes: profile.metrics?.sizeBytes,
        qScore: profile.qScore ?? 25,
        qualitySource: profile.qualitySource ?? 'fallback',
        revisionId: profile.revisionId ?? null,
        statsVersion: 2,
        statsSourceIndexId: profile.statsSourceIndexId ?? null,
        atk: profile.atk,
        def: profile.def,
        pageviews: profile.pageviews,
        categories: profile.categories,
        primaryCategory,
        wikibaseItem: profile.wikibaseItem,
        pageUrl: profile.pageUrl,
        defAt: new Date(),
      },
      update: {
        displayTitle: profile.displayTitle,
        snippet: profile.description,
        extract: profile.extract,
        imageUrl: profile.thumbnailUrl ?? profile.imageUrl,
        // Refresh the override on re-seed, but never blank a hand-curated DB
        // value: a null profile override leaves an existing custom image alone.
        ...(profile.customImageUrl
          ? { customImageUrl: profile.customImageUrl, isCustomArtwork: true }
          : {}),
        isSensitive,
        rarity: profile.rarity,
        articleBytes: profile.metrics?.sizeBytes,
        qScore: profile.qScore ?? 25,
        qualitySource: profile.qualitySource ?? 'fallback',
        revisionId: profile.revisionId ?? null,
        statsVersion: 2,
        statsSourceIndexId: profile.statsSourceIndexId ?? null,
        atk: profile.atk,
        def: profile.def,
        pageviews: profile.pageviews,
        categories: profile.categories,
        // A null assignment (no navbox, no topical category) leaves any
        // previously stored set alone rather than blanking it.
        ...(primaryCategory ? { primaryCategory } : {}),
        wikibaseItem: profile.wikibaseItem,
        pageUrl: profile.pageUrl,
        defAt: new Date(),
      },
    });
  }
}

/**
 * Guard against seeding a database that holds real player data.
 *
 * Seeding is idempotent for cards (upsert) and for the demo user (upsert by
 * username), but it also resets the demo account's coin balance, which would be
 * destructive against a shared environment. Set `SEED_DEMO_PASSWORD` to opt in
 * explicitly when the database already contains other users.
 */
async function assertSafeToSeedDemo(): Promise<void> {
  if (process.env.SEED_DEMO_PASSWORD) return;

  const realUsers = await countRealUsers();
  if (realUsers > 0) {
    throw new Error(
      `Refusing to seed: this database already contains ${realUsers} user(s) other than the ` +
        "demo account, and seeding resets the demo account's coin balance. Set " +
        'SEED_DEMO_PASSWORD to confirm this is a development database.',
    );
  }
}

async function countRealUsers(): Promise<number> {
  // The demo account itself does not count as a real user.
  return prisma.user.count({ where: { username: { not: DEMO_USER.username } } });
}

async function createDemoUser(): Promise<string> {
  const password = process.env.SEED_DEMO_PASSWORD ?? DEFAULT_DEMO_PASSWORD;
  const passwordHash = await hashPassword(password);

  const user = await prisma.user.upsert({
    where: { username: DEMO_USER.username },
    create: { ...DEMO_USER, passwordHash },
    update: { coins: DEMO_USER.coins, bio: DEMO_USER.bio, passwordHash },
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

  // Idempotent without a unique pair to skip on: only the first seed grants.
  const existing = await prisma.userCard.count({ where: { userId } });
  if (existing > 0) return;

  await prisma.userCard.createMany({
    data: cards.map((card, index) => ({
      userId,
      cardId: card.id,
      // Mark the two best as favourites so the favourites filter has results.
      isFavorite: index < 2,
    })),
  });
}

/**
 * Seed the achievement catalogue. The award helper upserts these on first
 * use, so this is belt-and-braces: a fresh database shows the full trophy
 * shelf (all locked) before anyone earns anything.
 */
async function seedAchievements(): Promise<void> {
  for (const def of ACHIEVEMENTS) {
    await prisma.achievement.upsert({
      where: { code: def.code },
      create: { code: def.code, name: def.name, description: def.description },
      update: { name: def.name, description: def.description },
    });
  }
}

/** One live listing, so the auction schema is exercised by the seed. */
async function createDemoAuction(userId: string): Promise<void> {
  const existing = await prisma.auction.findFirst({
    where: { sellerId: userId, status: 'ACTIVE' },
  });
  if (existing) return;

  const userCard = await prisma.userCard.findFirst({
    where: { userId },
    select: { id: true, cardId: true },
  });
  if (!userCard) return;

  await prisma.auction.create({
    data: {
      userCardId: userCard.id,
      cardId: userCard.cardId,
      sellerId: userId,
      currentBid: 120,
      startingBid: 100,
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
  // Cards-only mode (`SEED_CARDS_ONLY=1`) skips the demo account entirely:
  // card upserts are purely additive, so a live database with real players
  // can take the expanded catalogue without resetting anyone's balance.
  // Checked before any write so a refusal leaves the database untouched.
  const cardsOnly = process.env.SEED_CARDS_ONLY === '1';
  if (!cardsOnly) await assertSafeToSeedDemo();

  const profiles = await generateCatalogue();

  if (profiles.length === 0) {
    throw new Error(
      'No cards could be generated. Check that WIKIMEDIA_USER_AGENT is set and the network is reachable.',
    );
  }

  await persistCards(profiles);
  printSummary(profiles);

  await seedAchievements();

  if (cardsOnly) {
    process.stdout.write('\nCards-only seed: demo account untouched.\n');
    process.stdout.write('Done.\n');
    return;
  }

  const userId = await createDemoUser();
  await createDemoGuild(userId);
  await grantDemoCollection(userId);
  await createDemoAuction(userId);

  const password = process.env.SEED_DEMO_PASSWORD ?? DEFAULT_DEMO_PASSWORD;
  process.stdout.write(
    `\nDemo account ready: ${DEMO_USER.email} / ${password} (${DEMO_USER.coins} coins)\n`,
  );
  process.stdout.write('Done. Run `npm run dev` and open http://localhost:3000/login\n');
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
