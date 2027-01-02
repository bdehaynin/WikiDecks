/**
 * lib/server/bots.ts
 * ---------------------------------------------------------------------------
 * Players run by the game: creation, the daily routine, quick matches and
 * bot battle turns (the last-call buyer is in `bot-market.ts`). The rules
 * they follow live in `lib/bots.ts`.
 *
 * Nothing here runs unless `BOTS_ENABLED=1` in the environment, so merging
 * this code creates no bot until the owner switches it on.
 */

import { after } from 'next/server';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { sameUsername } from '@/lib/username';
import {
  BOT_ACTIVITY_INTERVAL_MS,
  BOT_COIN_CEILING,
  BOT_COIN_FLOOR,
  BOT_CREATE_BATCH,
  BOT_DAILY_ROUND,
  BOT_GUILD_FREE_SEATS,
  BOT_MAX_COLLECTION,
  BOT_MAX_LISTINGS,
  BOT_LEGACY_NAME_SUFFIX,
  BOT_STARTER_GUILD_SEATS,
  BOT_VISIT_ROUND,
  type BotSellableCopy,
  botAcceptsTrade,
  botBattleDue,
  botAnswer,
  botAttackCard,
  botBidAmount,
  botCardValue,
  botEmail,
  botRosterName,
  botListingHours,
  botListingKind,
  botListingPrices,
  botListingsWanted,
  botMarketKey,
  botStarterCards,
  botsEnabledFlag,
  isWellKnown,
  planBotListings,
  utcDayKey,
  utcDayStart,
  type BotRound,
  WELL_KNOWN_LIVING_MARK,
  WELL_KNOWN_LIVING_MIN_VIEWS,
  WELL_KNOWN_MIN_BYTES,
  WELL_KNOWN_MIN_VIEWS,
  WELL_KNOWN_TITLE_SKIP,
} from '@/lib/bots';
import { minNextBid } from '@/lib/auctions';
import { pickBotDecks, type BotDeckCopy } from '@/lib/bot-deck';
import { STARTER_GUILD_ID } from '@/lib/house';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { owesMove, type BattleState } from '@/lib/wiki-battle';
import { tacticalQuestionsForRarity } from '@/lib/battles';

import { readTurnStates } from '@/lib/server/battle-turns';
import { notifyWishlisters, placeBid, settleDueAuctions } from './auctions';
import { catalogueRarityCounts } from './catalogue-counts';
import { planPackCopies } from './pack-copies';
import { openStandardBooster } from './pack-opener';
import { respondTrade } from './trades';
import { BattleError, battleAction, createPendingBattle } from './wiki-battles';

/**
 * Bots join guilds as plain members (no chat, gifts or donations). One
 * switch, so the owner's choice is a one-line change.
 */
export const BOTS_JOIN_GUILDS = true;

export function botsEnabled(): boolean {
  return botsEnabledFlag(process.env.BOTS_ENABLED);
}

/** Bots tried for a quick match before saying that none is free. */
const QUICK_MATCH_TRIES = 50;
/** With less time than this to choose a deck, a match left open is not worth going back to. */
const QUICK_MATCH_REOPEN_MS = 10 * 60 * 1000;
const LIVE_BATTLE = ['pending', 'deck_selection', 'active'];

// ---------------------------------------------------------------------------
// Creation
// ---------------------------------------------------------------------------

interface CatalogueSize {
  total: number;
  byTier: Partial<Record<RarityTier, number>>;
}

/** Card counts per tier, from the pack-draw counters: counting reads every card. */
async function catalogueSize(): Promise<CatalogueSize> {
  const byTier = await catalogueRarityCounts();
  return { total: Object.values(byTier).reduce((sum, n) => sum + n, 0), byTier };
}

/**
 * Random playable cards of a tier, preferring ones that already have trivia,
 * and never one in `avoid`. A small tier is read through the rarity index; a
 * large one is read from a sample of the table sized to the need, because a
 * full scan of a big tier (or a fixed 2% sample of a big catalogue) takes
 * seconds per call.
 */
async function pickCards(
  rarity: RarityTier,
  count: number,
  avoid: readonly string[],
  size: CatalogueSize,
): Promise<string[]> {
  if (count <= 0) return [];
  const skip = avoid.length ? [...avoid] : [''];
  const playable = Prisma.sql`c.rarity = ${rarity}::"Rarity" AND NOT c."isSensitive"
      AND (c."imageUrl" IS NOT NULL OR c."customImageUrl" IS NOT NULL)`;
  const withTrivia = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT c.id FROM (SELECT DISTINCT "cardId" FROM trivia_questions) t
    JOIN cards c ON c.id = t."cardId"
    WHERE ${playable} AND c.id <> ALL(${skip}::text[])
    ORDER BY random() LIMIT ${count}
  `);
  const ids = withTrivia.map((row) => row.id);
  if (ids.length >= count) return ids;

  // Sampling reads about `want * total / tier` rows; the index reads `tier`.
  const tier = Math.max(size.byTier[rarity] ?? 0, 1);
  const want = (count - ids.length) * 4;
  const sampledRows = (want * size.total) / tier;
  const sources =
    tier <= sampledRows
      ? [Prisma.sql`cards c`]
      : [
          Prisma.raw(
            `cards c TABLESAMPLE SYSTEM (${Math.min(100, Math.max(0.1, (100 * want) / tier)).toFixed(3)})`,
          ),
          Prisma.sql`cards c`,
        ];
  for (const source of sources) {
    if (ids.length >= count) break;
    const more = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT c.id FROM ${source}
      WHERE ${playable} AND c.id <> ALL(${[...ids, ...skip]}::text[])
      ORDER BY random() LIMIT ${count - ids.length}
    `);
    ids.push(...more.map((row) => row.id));
  }
  return ids;
}

/**
 * Strips the legacy "_PNJ" ending from bot names. A bot whose plain name is
 * already held by any other account keeps its ending, so no name is shared.
 * Runs under the roster lock; once every bot is renamed it matches no row.
 */
async function dropLegacyBotNames(): Promise<number> {
  const suffix = `${BOT_LEGACY_NAME_SUFFIX}$`;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('bot-roster', 0))`;
    return tx.$executeRaw`
      UPDATE users AS u
      SET username = regexp_replace(u.username, ${suffix}, '', 'i')
      WHERE u."isBot"
        AND u.username ~* ${suffix}
        AND NOT EXISTS (
          SELECT 1 FROM users o
          WHERE o.id <> u.id
            AND lower(o.username) = lower(regexp_replace(u.username, ${suffix}, '', 'i'))
        )
    `;
  });
}

/**
 * Creates up to `limit` of the roster's missing bots, each with a starter
 * collection. Cards are picked first, outside the transaction, one query per
 * tier for the whole batch, so the transaction itself only writes rows.
 */
async function createMissingBots(now: Date, limit: number): Promise<number> {
  // One hashed list of lowercase names: Prisma's case-insensitive `in` tests
  // each of the 2,000 names against each account.
  // Read here and not with the file: auction pages load this module, and only the daily round
  // needs the 2,000 names.
  const { BOT_ROSTER } = await import('@/lib/bot-names');
  const roster = BOT_ROSTER.map((name) => name.toLowerCase());
  const existing = await prisma.$queryRaw<Array<{ username: string }>>`
    SELECT username FROM users WHERE "isBot" OR lower(username) = ANY(${roster}::text[])
  `;
  // A bot that still has the legacy ending (its plain name was taken) holds
  // its roster slot too, so it is never created twice.
  const takenNames = new Set(existing.map((row) => botRosterName(row.username).toLowerCase()));
  const missing = BOT_ROSTER.filter((name) => !takenNames.has(name.toLowerCase())).slice(0, limit);
  if (missing.length === 0) return 0;

  const held = await prisma.userCard.findMany({
    where: { user: { isBot: true } },
    select: { cardId: true },
    distinct: ['cardId'],
  });
  const avoid = held.map((row) => row.cardId);
  const size = await catalogueSize();
  // Each bot's starter set, drawn now so the picks below cover the batch.
  const starters = missing.map(() => botStarterCards(Math.random));
  const pool: Partial<Record<RarityTier, string[]>> = {};
  for (const tier of RARITY_TIERS) {
    const need = starters.reduce((sum, starter) => sum + (starter[tier] ?? 0), 0);
    const cards = await pickCards(tier, need, avoid, size);
    pool[tier] = cards;
    avoid.push(...cards);
  }

  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('bot-roster', 0))`;
      let created = 0;
      for (const [index, username] of missing.entries()) {
        const nameHolder = await tx.user.findFirst({
          where: { username: sameUsername(username) },
          select: { id: true },
        });
        // A player (or a parallel run) already holds the name; skip that bot.
        if (nameHolder) continue;
        const bot = await tx.user.create({
          data: {
            username,
            email: botEmail(username),
            isBot: true,
            guildScoringDisabled: true,
            coins: BOT_COIN_FLOOR,
            freeBoosters: 0,
            lastPackRefillAt: now,
            profilePublic: true,
          },
          select: { id: true },
        });
        let avatarCardId: string | null = null;
        // Highest tier first, so the profile photo is the best card.
        for (const tier of [...RARITY_TIERS].reverse()) {
          const cards = (pool[tier] ?? []).splice(0, starters[index]?.[tier] ?? 0);
          if (cards.length === 0) continue;
          avatarCardId ??= cards[0]!;
          await tx.userCard.createMany({
            data: cards.map((cardId) => ({ userId: bot.id, cardId, acquiredAt: now })),
          });
        }
        if (avatarCardId) {
          await tx.user.update({ where: { id: bot.id }, data: { avatarCardId } });
        }
        created += 1;
      }
      return created;
    },
    { timeout: 60_000 },
  );
}

// ---------------------------------------------------------------------------
// Daily routine
// ---------------------------------------------------------------------------

export interface BotTickResult {
  skipped: 'disabled' | 'already_ran' | null;
  coinsMinted: number;
  coinsBurned: number;
  joinedGuilds: number;
}

/** A started run older than this with no finish is treated as cut off. */
const BOT_TICK_STALE_MS = 10 * 60_000;

/**
 * Takes a job that runs once per `key`. A claim whose run never finished (the
 * function was stopped mid-run) is taken over after BOT_TICK_STALE_MS, so one
 * cut-off run cannot block a day.
 */
async function claimOnce(key: string, now: Date): Promise<boolean> {
  const staleBefore = new Date(now.getTime() - BOT_TICK_STALE_MS);
  const claimed = await prisma.$executeRaw`
    INSERT INTO bot_ticks (day, "ranAt") VALUES (${key}, ${now})
    ON CONFLICT (day) DO UPDATE SET "ranAt" = EXCLUDED."ranAt"
    WHERE bot_ticks."finishedAt" IS NULL AND bot_ticks."ranAt" < ${staleBefore}
  `;
  return claimed > 0;
}

/**
 * Once per UTC day: keep balances between floor and ceiling and seat bots in
 * guilds. The `bot_ticks` row makes it run once per day however often it is
 * called; a failed run removes its row so the next call retries. Creating
 * bots and listing their cards happen in the market activity below.
 */
export async function runDailyBotTick(now: Date = new Date()): Promise<BotTickResult> {
  const result: BotTickResult = { skipped: null, coinsMinted: 0, coinsBurned: 0, joinedGuilds: 0 };
  if (!botsEnabled()) return { ...result, skipped: 'disabled' };
  const day = utcDayKey(now);
  if (!(await claimOnce(day, now))) return { ...result, skipped: 'already_ran' };
  try {
    const [totals] = await prisma.$queryRaw<Array<{ minted: number; burned: number }>>`
      SELECT
        COALESCE(SUM(GREATEST(${BOT_COIN_FLOOR} - coins, 0)), 0)::int AS minted,
        COALESCE(SUM(GREATEST(coins - ${BOT_COIN_CEILING}, 0)), 0)::int AS burned
      FROM users WHERE "isBot"
    `;
    await prisma.$executeRaw`
      UPDATE users SET coins = LEAST(GREATEST(coins, ${BOT_COIN_FLOOR}), ${BOT_COIN_CEILING})
      WHERE "isBot" AND (coins < ${BOT_COIN_FLOOR} OR coins > ${BOT_COIN_CEILING})
    `;
    result.coinsMinted = totals?.minted ?? 0;
    result.coinsBurned = totals?.burned ?? 0;
    if (BOTS_JOIN_GUILDS) result.joinedGuilds = await seatBotsInGuilds();
    await prisma.$executeRaw`UPDATE bot_ticks SET "finishedAt" = NOW() WHERE day = ${day}`;
    return result;
  } catch (error) {
    await prisma.$executeRaw`DELETE FROM bot_ticks WHERE day = ${day}`.catch(() => undefined);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Market activity
// ---------------------------------------------------------------------------

export interface BotActivityResult {
  skipped: 'disabled' | 'too_soon' | 'already_ran' | null;
  created: number;
  listed: number;
  bids: number;
  packs: number;
  settled: number;
  /** Battles played between two bots this run (0 or 1). */
  battles: number;
}

/** `bot_ticks` key of the market activity's last run. */
const ACTIVITY_KEY = 'activity';

const nothingDone = (): BotActivityResult => ({
  skipped: null,
  created: 0,
  listed: 0,
  bids: 0,
  packs: 0,
  settled: 0,
  battles: 0,
});

/**
 * The small round on page views, at most once per `BOT_ACTIVITY_INTERVAL_MS`
 * across all instances.
 */
export async function runBotActivity(now: Date = new Date()): Promise<BotActivityResult> {
  if (!botsEnabled()) return { ...nothingDone(), skipped: 'disabled' };
  const due = new Date(now.getTime() - BOT_ACTIVITY_INTERVAL_MS);
  const claimed = await prisma.$executeRaw`
    INSERT INTO bot_ticks (day, "ranAt") VALUES (${ACTIVITY_KEY}, ${now})
    ON CONFLICT (day) DO UPDATE SET "ranAt" = EXCLUDED."ranAt"
    WHERE bot_ticks."ranAt" < ${due}
  `;
  if (claimed === 0) return { ...nothingDone(), skipped: 'too_soon' };
  const result = await playRound(now, BOT_VISIT_ROUND, VISIT_BUDGET_MS);
  await prisma.$executeRaw`UPDATE bot_ticks SET "finishedAt" = NOW() WHERE day = ${ACTIVITY_KEY}`;
  return result;
}

/**
 * The large round, once per UTC day (the cron). It has its own claim: a visit
 * a minute earlier must not cost the market its daily refill.
 */
export async function runDailyBotMarket(now: Date = new Date()): Promise<BotActivityResult> {
  if (!botsEnabled()) return { ...nothingDone(), skipped: 'disabled' };
  const key = botMarketKey(now);
  if (!(await claimOnce(key, now))) return { ...nothingDone(), skipped: 'already_ran' };
  try {
    const result = await playRound(now, BOT_DAILY_ROUND, DAILY_BUDGET_MS);
    await prisma.$executeRaw`UPDATE bot_ticks SET "finishedAt" = NOW() WHERE day = ${key}`;
    return result;
  } catch (error) {
    await prisma.$executeRaw`DELETE FROM bot_ticks WHERE day = ${key}`.catch(() => undefined);
    throw error;
  }
}

/** Time a round may take. The cron's function stops at 300 s. */
const VISIT_BUDGET_MS = 40_000;
const DAILY_BUDGET_MS = 220_000;

/**
 * One round of market activity: settle lots that closed, have bots list a
 * card, bid on other bots' lots (never on a lot a player bid on, never above
 * the fair price), open packs, then create missing bots. What keeps the market
 * alive comes first; each part stops at its share of the time.
 */
async function playRound(now: Date, round: BotRound, budgetMs: number): Promise<BotActivityResult> {
  const result = nothingDone();
  const started = Date.now();
  const until = (share: number) => started + budgetMs * share;

  // One call settles at most 100 lots, and several hundred close each day.
  let settled: number;
  do {
    settled = (await settleDueAuctions(now)).settled.length;
    result.settled += settled;
  } while (settled > 0 && Date.now() < until(0.25));

  const live = await prisma.auction.count({
    where: { status: 'ACTIVE', seller: { isBot: true } },
  });
  const sellers = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT u.id FROM users u
    WHERE u."isBot"
      AND (SELECT COUNT(*) FROM auctions a WHERE a."sellerId" = u.id AND a.status = 'ACTIVE')
        < ${BOT_MAX_LISTINGS}
    ORDER BY random() LIMIT ${botListingsWanted(round, live)}
  `;
  result.listed = await listBotCards(
    now,
    sellers.map((row) => row.id),
    until(0.5),
  );
  result.bids = await placeBotBids(now, round.bids, until(0.75));
  result.packs = await openBotPacks(now, round.packs, until(0.8));

  await dropLegacyBotNames();
  while (result.created < round.create && Date.now() < until(0.95)) {
    const created = await createMissingBots(now, BOT_CREATE_BATCH);
    if (created === 0) break;
    result.created += created;
  }
  if (botBattleDue(Math.random)) {
    // Last, and never fatal: the market work above is already done.
    result.battles = await playBotBattle().catch((error: unknown) => {
      console.error('[bots] bot battle failed:', error);
      return 0;
    });
  }
  return result;
}

/**
 * A few bots open a standard booster each, so their collections keep
 * growing and they always have cards to list. Bots never take a card's
 * "first pulled" credit, which stays for players, and stop at
 * `BOT_MAX_COLLECTION` cards.
 */
async function openBotPacks(now: Date, limit: number, stopAt: number): Promise<number> {
  const openers = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT u.id FROM users u
    WHERE u."isBot"
      AND (SELECT COUNT(*) FROM user_cards uc WHERE uc."userId" = u.id) < ${BOT_MAX_COLLECTION}
    ORDER BY random() LIMIT ${limit}
  `;
  let opened = 0;
  for (const bot of openers) {
    if (Date.now() >= stopAt) break;
    const opening = await openStandardBooster();
    if (opening.source !== 'database' || opening.cards.length === 0) break;
    const plan = planPackCopies(bot.id, opening.cards, opening.variants);
    await prisma.userCard.createMany({
      data: plan.data.map((copy) => ({ ...copy, acquiredAt: now })),
    });
    opened += 1;
  }
  return opened;
}

/**
 * Bids by bots on other bots' lots. Only lots no player has bid on, only up
 * to the card's value, and the check is repeated inside the bid's own
 * transaction (`placeBid`'s `botOnly`), so a player's bid always stops bots.
 */
async function placeBotBids(now: Date, limit: number, stopAt: number): Promise<number> {
  const lots = await prisma.$queryRaw<
    Array<{
      id: string;
      sellerId: string;
      highestBidderId: string | null;
      startingBid: number;
      currentBid: number;
      rarity: string;
      cardId: string;
    }>
  >`
    SELECT a.id, a."sellerId", a."highestBidderId", a."startingBid", a."currentBid",
      c.rarity::text AS rarity, c.id AS "cardId"
    FROM auctions a
    JOIN users s ON s.id = a."sellerId" AND s."isBot"
    JOIN user_cards uc ON uc.id = a."userCardId"
    JOIN cards c ON c.id = uc."cardId"
    WHERE a.status = 'ACTIVE' AND a."expiresAt" > ${new Date(now.getTime() + 60_000)}
      AND NOT EXISTS (
        SELECT 1 FROM bids b JOIN users p ON p.id = b."bidderId"
        WHERE b."auctionId" = a.id AND NOT p."isBot"
      )
    ORDER BY random() LIMIT ${limit}
  `;
  let placed = 0;
  for (const lot of lots) {
    if (Date.now() >= stopAt) break;
    const value = botCardValue(lot.rarity as RarityTier, lot.cardId);
    const amount = botBidAmount(value, minNextBid(lot), Math.random);
    if (amount === null) continue;
    const skip = [lot.sellerId, lot.highestBidderId ?? lot.sellerId];
    const [bidder] = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM users
      WHERE "isBot" AND coins >= ${amount} AND id <> ALL(${skip}::text[])
      ORDER BY random() LIMIT 1
    `;
    if (!bidder) continue;
    const outcome = await placeBid(lot.id, bidder.id, amount, undefined, { botOnly: true });
    if (outcome.kind === 'ok') placed += 1;
  }
  return placed;
}

let lastLazyCheck = 0;

/**
 * Runs the bots' work after the current response, when a page that lists
 * auctions or battles is opened (crons only run once a day). Never fails the
 * request it rides on.
 */
export function scheduleBotTick(): void {
  if (!botsEnabled()) return;
  try {
    after(() => maybeRunBotTick());
  } catch {
    // Outside a request (tests, scripts): skip.
  }
}

/**
 * Lazy trigger from busy pages. Cheap: one check per instance a minute; the
 * `bot_ticks` rows stop repeats across instances (daily routine once a day,
 * market activity once per `BOT_ACTIVITY_INTERVAL_MS`).
 */
export async function maybeRunBotTick(now: Date = new Date()): Promise<void> {
  if (!botsEnabled()) return;
  if (now.getTime() - lastLazyCheck < 60_000) return;
  lastLazyCheck = now.getTime();
  try {
    await runDailyBotTick(now);
  } catch (error) {
    console.error('[bots] daily routine failed:', error);
  }
  try {
    await runBotActivity(now);
  } catch (error) {
    console.error('[bots] market activity failed:', error);
  }
}

/**
 * Seats bots that have no guild: the starter guild first (up to
 * `BOT_STARTER_GUILD_SEATS` bots), then open player guilds with seats to
 * spare, one bot per guild. No join message: bots never post in chat.
 */
async function seatBotsInGuilds(): Promise<number> {
  const free = await prisma.user.findMany({
    where: { isBot: true, guildMembership: { none: {} } },
    select: { id: true },
  });
  let joined = 0;
  for (const bot of free) {
    const starter = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT g.id FROM guilds g
      WHERE g.id = ${STARTER_GUILD_ID}
        AND (SELECT COUNT(*) FROM guild_members m WHERE m."guildId" = g.id) < g."maxMembers"
        AND (SELECT COUNT(*) FROM guild_members m JOIN users u ON u.id = m."userId"
             WHERE m."guildId" = g.id AND u."isBot") < ${BOT_STARTER_GUILD_SEATS}
    `);
    const target =
      starter[0] ??
      (
        await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT g.id FROM guilds g
          WHERE NOT g."isHouse" AND g."accessType" = 'OPEN'
            AND (SELECT COUNT(*) FROM guild_members m WHERE m."guildId" = g.id)
              <= g."maxMembers" - ${BOT_GUILD_FREE_SEATS}
            AND NOT EXISTS (
              SELECT 1 FROM guild_members m JOIN users u ON u.id = m."userId"
              WHERE m."guildId" = g.id AND u."isBot"
            )
          ORDER BY random() LIMIT 1
        `)
      )[0];
    if (!target) break;
    try {
      await prisma.guildMember.create({
        data: { guildId: target.id, userId: bot.id, role: 'MEMBER' },
      });
      joined += 1;
    } catch (error) {
      // A seat taken in the meantime: try again tomorrow.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
    }
  }
  return joined;
}

/** Copies these bots hold in a live battle, which they can neither list nor field. */
async function botCopiesInBattle(...botIds: string[]): Promise<Set<string>> {
  const rows = await prisma.wikiBattle.findMany({
    where: {
      OR: [{ opponentId: { in: botIds } }, { challengerId: { in: botIds } }],
      status: { in: LIVE_BATTLE },
    },
    select: { cardIds: true },
  });
  return new Set(rows.flatMap((row) => row.cardIds));
}

/** Most catalogue rows one draw of well-known cards reads. */
const WELL_KNOWN_DRAW_MAX = 800;
/** Rows to read per well-known card wanted, from each tier's measured share. */
const WELL_KNOWN_DRAW_PER_CARD: Readonly<Partial<Record<RarityTier, number>>> = {
  SUPER_RARE: 35,
  ULTRA_RARE: 6,
  LEGENDARY: 6,
};

/**
 * Random well-known cards of a tier (`isWellKnown`, same rule) that no bot
 * holds yet, so the market does not show the same names twice. Reads a few
 * random slots of the tier by primary key, never the table: a tier's slots
 * are dense, from 0 to its card count.
 */
async function drawWellKnownCards(
  tier: RarityTier,
  count: number,
  tierSize: number,
): Promise<string[]> {
  if (count <= 0 || tierSize <= 0) return [];
  const reads = Math.min(count * (WELL_KNOWN_DRAW_PER_CARD[tier] ?? 0), WELL_KNOWN_DRAW_MAX);
  const slots = Array.from({ length: reads }, () => Math.floor(Math.random() * tierSize));
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH drawn AS MATERIALIZED (
      SELECT c.id
      FROM pack_draw_slots s
      JOIN cards c ON c.id = s."cardId"
      WHERE s.rarity = ${tier}::"Rarity" AND s.slot = ANY(${slots}::int[])
        AND c.pageviews >= ${WELL_KNOWN_MIN_VIEWS}
        AND (c.pageviews >= ${WELL_KNOWN_LIVING_MIN_VIEWS} OR c.snippet !~ ${WELL_KNOWN_LIVING_MARK})
        AND c."articleBytes" >= ${WELL_KNOWN_MIN_BYTES[tier] ?? 0}
        AND c."displayTitle" !~ ${WELL_KNOWN_TITLE_SKIP}
        AND NOT c."isSensitive"
        AND (c."imageUrl" IS NOT NULL OR c."customImageUrl" IS NOT NULL)
    )
    SELECT d.id FROM drawn d
    WHERE NOT EXISTS (
      SELECT 1 FROM user_cards uc JOIN users u ON u.id = uc."userId"
      WHERE uc."cardId" = d.id AND u."isBot"
    )
    ORDER BY random() LIMIT ${count}
  `);
  return rows.map((row) => row.id);
}

/** Sellers served at a time, so each batch's catalogue draw stays short. */
const BOT_LISTING_BATCH = 40;

/** The given bots, all under `BOT_MAX_LISTINGS`, each list one card. */
async function listBotCards(now: Date, botIds: readonly string[], stopAt: number): Promise<number> {
  let listed = 0;
  for (let at = 0; at < botIds.length && Date.now() < stopAt; at += BOT_LISTING_BATCH) {
    listed += await listBotCardBatch(now, botIds.slice(at, at + BOT_LISTING_BATCH), stopAt);
  }
  return listed;
}

/**
 * One batch of `listBotCards`. What is listed follows `BOT_LISTING_MIX`; which
 * bot lists what is `planBotListings`.
 */
async function listBotCardBatch(
  now: Date,
  botIds: readonly string[],
  stopAt: number,
): Promise<number> {
  const fielded = await botCopiesInBattle(...botIds);
  const held = await prisma.userCard.findMany({
    where: { userId: { in: [...botIds] }, inAuction: false, isFavorite: false },
    select: {
      id: true,
      userId: true,
      card: {
        select: {
          id: true,
          rarity: true,
          pageviews: true,
          articleBytes: true,
          displayTitle: true,
          snippet: true,
          isSensitive: true,
          imageUrl: true,
          customImageUrl: true,
        },
      },
    },
  });
  const copiesByBot = new Map<string, BotSellableCopy[]>(botIds.map((id) => [id, []]));
  for (const { id, userId, card } of held) {
    if (fielded.has(id)) continue;
    const tier = card.rarity as RarityTier;
    copiesByBot.get(userId)?.push({
      copyId: id,
      cardId: card.id,
      tier,
      known:
        !card.isSensitive &&
        Boolean(card.imageUrl ?? card.customImageUrl) &&
        isWellKnown({ ...card, rarity: tier, title: card.displayTitle }),
    });
  }
  const plans = planBotListings(
    [...copiesByBot].map(([botId, copies]) => ({ botId, copies })),
    botIds.map(() => botListingKind(Math.random)),
    Math.random,
  );

  // Well-known cards no seller holds come from the catalogue, one draw per tier.
  const needed = new Map<RarityTier, number>();
  for (const { copy, kind } of plans) {
    if (!copy) needed.set(kind.tier, (needed.get(kind.tier) ?? 0) + 1);
  }
  const drawn = new Map<RarityTier, string[]>();
  if (needed.size > 0) {
    const { byTier } = await catalogueSize();
    for (const [tier, count] of needed) {
      drawn.set(tier, await drawWellKnownCards(tier, count, byTier[tier] ?? 0));
    }
  }

  const listed: string[] = [];
  for (const { botId, copy: planned, kind } of plans) {
    if (Date.now() >= stopAt) break;
    const newCardId = planned ? undefined : drawn.get(kind.tier)?.pop();
    // A draw that came up short must not leave the market short: any copy will do.
    const spare = copiesByBot.get(botId) ?? [];
    const copy =
      planned ?? (newCardId ? undefined : spare[Math.floor(Math.random() * spare.length)]);
    const cardId = copy?.cardId ?? newCardId;
    if (!cardId) continue;
    const value = botCardValue(copy?.tier ?? kind.tier, cardId);
    const prices = botListingPrices(value, Math.random);
    const auction = await prisma.$transaction(async (tx) => {
      let userCardId = copy?.copyId;
      if (userCardId) {
        const flagged = await tx.userCard.updateMany({
          where: { id: userCardId, userId: botId, inAuction: false },
          data: { inAuction: true },
        });
        if (flagged.count === 0) return null;
      } else {
        const created = await tx.userCard.create({
          data: { userId: botId, cardId, acquiredAt: now, inAuction: true },
          select: { id: true },
        });
        userCardId = created.id;
      }
      return tx.auction.create({
        data: {
          userCardId,
          cardId,
          sellerId: botId,
          startingBid: prices.startingBid,
          currentBid: 0,
          expiresAt: new Date(now.getTime() + botListingHours(Math.random) * 3_600_000),
        },
        select: { id: true },
      });
    });
    if (auction) listed.push(auction.id);
  }
  // Players who wishlisted a listed card hear about it, like any listing.
  for (const id of listed) {
    await notifyWishlisters(id).catch((error: unknown) => {
      console.warn('[bots] wishlist alerts failed', id, error);
    });
  }
  return listed.length;
}

// ---------------------------------------------------------------------------
// Quick match and bot battle turns
// ---------------------------------------------------------------------------

/**
 * How strong a quick-match bot's deck is next to the player's best deck
 * (sum of ATK and DEF of their three strongest articles). A little below
 * even, so a good deck usually wins but a weak one still has a fair game.
 */
export const BOT_DECK_STRENGTH = 0.9;

interface BotCopy extends BotDeckCopy {
  quizReady: boolean;
}

/** Three copies of three different articles, in the order given. */
function firstTrio(pool: BotCopy[], start = 0): BotCopy[] | null {
  const trio: BotCopy[] = [];
  for (let i = start; i < pool.length && trio.length < 3; i += 1) {
    if (!trio.some((copy) => copy.cardId === pool[i]!.cardId)) trio.push(pool[i]!);
  }
  return trio.length === 3 ? trio : null;
}

/**
 * Up to three decks a bot can lock, best quiz material first. With a target
 * strength, see `pickBotDecks`.
 * Every deck holds three different articles, as for players.
 */
async function botDeckCandidates(botId: string, target?: number): Promise<string[][]> {
  const fielded = await botCopiesInBattle(botId);
  const copies = await prisma.userCard.findMany({
    where: { userId: botId, inAuction: false, card: { isSensitive: false } },
    select: {
      id: true,
      card: {
        select: {
          id: true,
          atk: true,
          def: true,
          rarity: true,
          pageviews: true,
        },
      },
    },
  });
  // Asked with `_count`, Prisma counts the questions of every card of the game first.
  const written = await prisma.triviaQuestion.groupBy({
    by: ['cardId'],
    where: { cardId: { in: [...new Set(copies.map((copy) => copy.card.id))] } },
    _count: true,
  });
  const questionsOf = new Map(written.map((row) => [row.cardId, row._count]));
  const free: BotCopy[] = copies
    .filter((copy) => !fielded.has(copy.id))
    .map((copy) => ({
      id: copy.id,
      cardId: copy.card.id,
      power: copy.card.atk + copy.card.def,
      pageviews: copy.card.pageviews,
      quizReady:
        (questionsOf.get(copy.card.id) ?? 0) >=
        tacticalQuestionsForRarity(copy.card.rarity as RarityTier),
    }))
    .sort(() => Math.random() - 0.5);
  const ready = free.filter((copy) => copy.quizReady);
  // Questions are written for a deck as it is locked: those in stock do not decide the cards.
  if (target && target > 0) return pickBotDecks(free, target);
  const ordered = [...ready, ...free.filter((copy) => !copy.quizReady)];
  const decks: string[][] = [];
  const used = new Set<string>();
  while (decks.length < 3) {
    const trio = firstTrio(ordered.filter((copy) => !used.has(copy.id)));
    if (!trio) break;
    trio.forEach((copy) => used.add(copy.id));
    decks.push(trio.map((copy) => copy.id));
  }
  return decks;
}

/** ATK + DEF of the player's three strongest different articles. */
async function playerDeckStrength(playerId: string): Promise<number> {
  const [row] = await prisma.$queryRaw<Array<{ total: number | null }>>`
    SELECT SUM(top.power)::int AS total FROM (
      SELECT MAX(c.atk + c.def) AS power
      FROM user_cards uc JOIN cards c ON c.id = uc."cardId"
      WHERE uc."userId" = ${playerId} AND NOT uc."inAuction"
      GROUP BY c.id ORDER BY power DESC LIMIT 3
    ) top
  `;
  return row?.total ?? 0;
}

/**
 * Starts a battle against a bot for a player who wants a game now. It uses
 * no daily challenge (only the first few a day pay, see `battleAction`); the
 * bot accepts and locks its deck at once, and the battle is unrated.
 *
 * A match left before choosing a deck is taken up again: each new one would stay in the list,
 * waiting for its move, for a day.
 */
export async function startQuickMatch(playerId: string): Promise<{ id: string }> {
  if (!botsEnabled()) throw new BattleError('Quick match is not available right now.', 503);
  const unstarted = await prisma.wikiBattle.findMany({
    where: {
      challengerId: playerId,
      opponent: { isBot: true },
      status: 'deck_selection',
      expiresAt: { gt: new Date(Date.now() + QUICK_MATCH_REOPEN_MS) },
    },
    orderBy: { expiresAt: 'desc' },
    take: 5,
    select: { id: true },
  });
  if (unstarted.length > 0) {
    const states = await readTurnStates(unstarted.map(({ id }) => id));
    const left = unstarted.find(({ id }) => {
      const state = states.get(id);
      return state && owesMove('deck_selection', state, playerId);
    });
    if (left) return left;
  }
  // The least busy ones first, in random order. Chosen by the database: the whole list of
  // bots weighed 90 kB, for each quick match.
  const order = await prisma.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM users u
    LEFT JOIN (
      SELECT "opponentId", COUNT(*) AS live FROM wiki_battles
      WHERE status = ANY(${LIVE_BATTLE}) GROUP BY "opponentId"
    ) busy ON busy."opponentId" = u.id
    WHERE u."isBot" AND NOT EXISTS (
      SELECT 1 FROM user_blocks b WHERE b."blockerId" = ${playerId} AND b."blockedId" = u.id
    )
    ORDER BY COALESCE(busy.live, 0), random()
    LIMIT ${QUICK_MATCH_TRIES}
  `;
  // The bot's deck is picked near the player's best deck, so a strong
  // collection meets a real fight and a new player is not crushed.
  const target = Math.round((await playerDeckStrength(playerId)) * BOT_DECK_STRENGTH);
  for (const bot of order) {
    const decks = await botDeckCandidates(bot.id, target);
    if (decks.length === 0) continue;
    const { id } = await prisma.$transaction((tx) => createPendingBattle(tx, playerId, bot.id));
    try {
      await battleAction(id, bot.id, { action: 'accept' });
      for (const deck of decks) {
        try {
          await battleAction(id, bot.id, { action: 'submit_deck', cardIds: deck });
          return { id };
        } catch (error) {
          // A card without quiz questions yet: try the next trio.
          if (!(error instanceof BattleError)) throw error;
        }
      }
    } catch (error) {
      await prisma.wikiBattle.delete({ where: { id } }).catch(() => undefined);
      throw error;
    }
    // No playable deck: drop the battle so it does not use the challenge.
    await prisma.wikiBattle.delete({ where: { id } }).catch(() => undefined);
  }
  throw new BattleError('No opponent is free right now. Try again in a minute.', 503);
}

/**
 * A bot's answer to a player's trade offer, given right after it is made:
 * it accepts when the offer is fair to it (`botAcceptsTrade`), otherwise it
 * declines. Returns the trade's new status, or null when the receiver is
 * not a bot or the trade is no longer pending.
 */
export async function botRespondToTrade(tradeId: string): Promise<'ACCEPTED' | 'REJECTED' | null> {
  const trade = await prisma.trade.findUnique({
    where: { id: tradeId },
    select: {
      status: true,
      senderId: true,
      receiverId: true,
      senderCoins: true,
      receiverCoins: true,
      receiver: { select: { isBot: true } },
      offeredCards: {
        select: {
          side: true,
          userCard: { select: { card: { select: { id: true, rarity: true } } } },
        },
      },
    },
  });
  if (!trade || trade.status !== 'PENDING' || !trade.receiver.isBot) return null;
  const side = (wanted: string) =>
    trade.offeredCards
      .filter((slot) => slot.side === wanted)
      .map((slot) => ({
        cardId: slot.userCard.card.id,
        rarity: slot.userCard.card.rarity as RarityTier,
      }));
  const acceptedTodayFromPlayer = await prisma.trade.count({
    where: {
      senderId: trade.senderId,
      receiverId: trade.receiverId,
      status: 'ACCEPTED',
      resolvedAt: { gte: utcDayStart(new Date()) },
    },
  });
  const accept = botAcceptsTrade({
    gives: side('RECEIVER'),
    gets: side('SENDER'),
    coinsOut: trade.receiverCoins,
    coinsIn: trade.senderCoins,
    acceptedTodayFromPlayer,
  });
  if (accept) {
    const outcome = await respondTrade(trade.receiverId, tradeId, 'ACCEPT');
    if (outcome.kind === 'ok') return 'ACCEPTED';
  }
  const declined = await respondTrade(trade.receiverId, tradeId, 'REJECT');
  return declined.kind === 'ok' ? 'REJECTED' : null;
}

/** True when the account is a player run by the game. */
export async function isBotUser(userId: string): Promise<boolean> {
  const row = await prisma.user.findUnique({ where: { id: userId }, select: { isBot: true } });
  return row?.isBot === true;
}

/**
 * Plays every move that is a bot's in a battle with a bot in it: accepting,
 * locking a deck, defending (answering each question) and attacking. Stops
 * at a player's move, so in a battle against a player it is called after
 * each of the player's requests and the player never waits on the bot; in a
 * battle between two bots it plays the whole battle. Returns whether the
 * battle may have changed since the caller read it.
 */
export async function runBotTurns(
  battleId: string,
  random: () => number = Math.random,
): Promise<boolean> {
  const battle = await prisma.wikiBattle.findUnique({
    where: { id: battleId },
    select: {
      status: true,
      challenger: { select: { id: true, isBot: true } },
      opponent: { select: { id: true, isBot: true } },
    },
  });
  if (!battle) return false;
  const bots = new Set(
    [battle.challenger, battle.opponent].filter((p) => p.isBot).map((p) => p.id),
  );
  if (bots.size === 0) return false;
  if (battle.status === 'completed' || battle.status === 'cancelled') return true;
  let moved = false;
  // A battle between two bots takes about 30 moves (3 per card's questions).
  for (let step = 0; step < 64; step += 1) {
    const row = await prisma.wikiBattle.findUnique({
      where: { id: battleId },
      select: { status: true, state: true, opponentId: true },
    });
    if (!row) return true;
    const state = row.state as unknown as BattleState;
    try {
      if (row.status === 'pending') {
        if (!bots.has(row.opponentId)) return moved;
        await battleAction(battleId, row.opponentId, { action: 'accept' });
        moved = true;
        continue;
      }
      if (row.status === 'deck_selection') {
        const chooser = state.players.find((p) => bots.has(p.id) && p.deck.length === 0);
        if (!chooser) return moved;
        // Lock the first playable trio.
        let locked = false;
        for (const deck of await botDeckCandidates(chooser.id)) {
          try {
            await battleAction(battleId, chooser.id, { action: 'submit_deck', cardIds: deck });
            locked = true;
            moved = true;
            break;
          } catch (error) {
            if (!(error instanceof BattleError)) throw error;
          }
        }
        if (!locked) return moved;
        continue;
      }
      if (row.status !== 'active') return true;
      const pending = state.pending;
      if (pending) {
        const defender = state.players.find((p) => p.id !== pending.attackerId);
        if (!defender || !bots.has(defender.id)) return moved;
        const question = state.quizzes[pending.cardId]?.[pending.answers.length];
        if (!question) return moved;
        await battleAction(battleId, defender.id, {
          action: 'open_question',
          cardId: pending.cardId,
        });
        moved = true;
        await battleAction(battleId, defender.id, {
          action: 'submit_single_answer',
          cardId: pending.cardId,
          questionId: question.id,
          answer: botAnswer(question, random),
        });
        continue;
      }
      const attacker = state.players.find((p) => p.id === state.turnUserId);
      if (!attacker || !bots.has(attacker.id)) return moved;
      const cardId = botAttackCard(attacker.deck, attacker.used, random);
      if (!cardId) return moved;
      await battleAction(battleId, attacker.id, { action: 'submit_attack', cardId });
      moved = true;
    } catch (error) {
      // A player moved at the same moment: their next request resumes.
      if (error instanceof BattleError) return true;
      throw error;
    }
  }
  return moved;
}

/**
 * Two bots play a whole battle against each other, so players opening the
 * battle pages see recent play. Bots that are free (no live battle) and have
 * a playable deck are picked at random. Bots earn no coins and battles with
 * a bot never count on the ladder (see `battleAction` and `battle-ladder.ts`).
 * Returns 1 when a battle finished, else 0. A battle cut off midway expires
 * like any other.
 */
export async function playBotBattle(random: () => number = Math.random): Promise<number> {
  if (!botsEnabled()) return 0;
  const candidates = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT u.id FROM users u
    WHERE u."isBot"
      AND (SELECT COUNT(*) FROM user_cards uc WHERE uc."userId" = u.id AND NOT uc."inAuction") >= 3
      AND NOT EXISTS (
        SELECT 1 FROM wiki_battles b
        WHERE b.status IN ('pending', 'deck_selection', 'active')
          AND (b."challengerId" = u.id OR b."opponentId" = u.id)
      )
    ORDER BY random() LIMIT 8
  `;
  const ready: string[] = [];
  for (const bot of candidates) {
    if (ready.length === 2) break;
    if ((await botDeckCandidates(bot.id)).length > 0) ready.push(bot.id);
  }
  if (ready.length < 2) return 0;
  const [challengerId, opponentId] = ready as [string, string];
  let id: string;
  try {
    ({ id } = await prisma.$transaction((tx) => createPendingBattle(tx, challengerId, opponentId)));
  } catch (error) {
    // A rule refused the battle (it uses no daily challenge): try on a later run.
    if (error instanceof BattleError) return 0;
    throw error;
  }
  await runBotTurns(id, random);
  const done = await prisma.wikiBattle.findUnique({ where: { id }, select: { status: true } });
  if (done?.status === 'completed') return 1;
  // No playable deck after all, or stuck: drop it rather than leave both
  // bots' cards locked in a live battle until it expires.
  if (done) await prisma.wikiBattle.delete({ where: { id } }).catch(() => undefined);
  return 0;
}
