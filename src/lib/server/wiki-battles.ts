import 'server-only';
import { coinReason } from '@/lib/coin-ledger';
import { retryOnConflict } from '@/lib/server/transaction-errors';
import { randomInt, randomUUID } from 'node:crypto';

import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { isProTier, TIER_LIMITS } from '@/lib/pro';
import { resolveCardImage } from '@/lib/artwork-overrides';
import {
  advanceParty,
  revealIfAllAnswered,
  partyDeadline,
  BATTLE_EXPIRY_MS,
  battleCoins,
  paidBattleCoins,
  BATTLE_DECK_CARDS,
  BATTLE_UNAVAILABLE_LOCKS,
  NEED_CARDS_MESSAGE,
  PARTY_MAX,
  PARTY_MIN,
  PARTY_QUESTIONS,
  partySameKind,
  partyCode,
  partyEligible,
  forgetArticles,
  publicBattle,
  publicCard,
  publicParty,
  answerInParty,
  reactInBattle,
  reactInParty,
  QUESTION_MS,
  TIMED_OUT,
  expireDefense,
  owesMove,
  PARTY_HOST_SEEN_MS,
  partyHostAway,
  playerToMove,
  resolveDefense,
  settleTurnTimeout,
  TURN_MS,
  type BattleCard,
  type BattleState,
  type BattleView,
  type Fighter,
  type PartyState,
  type PartyView,
} from '@/lib/wiki-battle';
import { readTurnStates } from '@/lib/server/battle-turns';
import { hasBattleLockedCopy, lockUserCardRows } from '@/lib/server/battle-copy-lock';
import { collectionLocks } from '@/lib/server/collection-tools';
import {
  articleQuestions,
  LAST_RESORT_IDS,
  questionKind,
  type QuestionArticle,
} from '@/lib/article-questions';
import { loadTriviaQuizzes, markTriviaSeen, withTrivia } from '@/lib/server/trivia';
import { relatedDescriptions } from '@/lib/server/related-articles';
import { cachedBoard } from '@/lib/server/board-cache';
import { requestTriviaFor, waitForTrivia } from '@/lib/server/trivia-on-demand';
import {
  TACTICAL_QUESTIONS_PER_RARITY,
  tacticalQuestionsForRarity,
  type BattleQuizQuestion,
} from '@/lib/battles';
import { matchesBlockedWords } from '@/lib/content-preferences';
import { trendingKey } from '@/lib/trending';
import { trendingTitleKeys } from '@/lib/server/trending';
import { avatarCardSelect, toAvatarCardView } from '@/lib/avatar';
import { waitForWikipedia } from '@/lib/with-deadline';
import { getArticlePlainText } from '@/lib/wikipedia';
import type { BattleRatingResult } from '@/lib/battle-rating';
import { applyBattleRating, ladderStanding } from '@/lib/server/battle-ladder';
import { withRelated } from '@/lib/server/with-related';
import { botsEnabledFlag } from '@/lib/bots';
import { lockPlayerPair } from '@/lib/server/blocks';
import { contactAllowed } from '@/lib/server/social';
import { playerBattlePay } from '@/lib/server/fair-play';
import { recordGuildActivity } from '@/lib/server/guild-activity';
import { BOT_WIN_GUILD_POINTS } from '@/lib/guilds';
import { untilTomorrow } from '@/lib/leaderboard-hints';

/** Guild and weekly points for a 1v1 wiki battle win. */
export const WIKI_BATTLE_GUILD_POINTS = 500;
/** Guild and weekly points for beating a player run by the game (see `lib/guilds.ts`). */
export { BOT_WIN_GUILD_POINTS };

type Tx = Prisma.TransactionClient;
const random = () => randomInt(0, 0x1000000) / 0x1000000;
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const liveBattle = ['pending', 'deck_selection', 'active'];
/** Most questions any card asks in a 1v1 battle (Legendary). */
const MAX_DUEL_QUESTIONS = Math.max(...Object.values(TACTICAL_QUESTIONS_PER_RARITY));
const terminalParty = ['finished', 'cancelled'];

async function currentNames(
  tx: Pick<Tx, 'user'>,
  players: Array<{ id: string; username: string; isBot?: boolean }>,
) {
  const names = await tx.user.findMany({
    where: { id: { in: players.map((p) => p.id) } },
    select: { id: true, username: true, isBot: true },
  });
  const byId = new Map(names.map((p) => [p.id, p]));
  for (const player of players) {
    const row = byId.get(player.id);
    player.username = row?.username ?? player.username;
    // Players run by the game are told apart by this flag, not by their name.
    player.isBot = row?.isBot === true;
  }
}

/** How many finished battles between two players each of them won, counted by the database. */
function winsBetween(tx: Pick<Tx, '$queryRaw'>, [a, b]: BattleState['players']) {
  return tx.$queryRaw<Array<{ winnerId: string; wins: number }>>`
    SELECT "state"->>'winnerId' AS "winnerId", COUNT(*)::int AS "wins"
    FROM "wiki_battles"
    WHERE "status" = 'completed' AND "state"->>'winnerId' IS NOT NULL
      AND (("challengerId" = ${a.id} AND "opponentId" = ${b.id})
        OR ("challengerId" = ${b.id} AND "opponentId" = ${a.id}))
    GROUP BY 1
  `;
}

async function applyContentPreferences(
  tx: Pick<Tx, 'user' | 'card'>,
  viewerId: string,
  cards: Array<Omit<BattleCard, 'snippet'>>,
) {
  const viewer = await tx.user.findUnique({
    where: { id: viewerId },
    select: { blockedWords: true },
  });
  const words = viewer?.blockedWords ?? [];
  if (!words.length || !cards.length) return;
  const metadata = await tx.card.findMany({
    where: { id: { in: [...new Set(cards.map((c) => c.id))] } },
    select: { id: true, snippet: true, displayTitle: true, categories: true },
  });
  const byId = new Map(metadata.map((card) => [card.id, card]));
  for (const card of cards) {
    const source = byId.get(card.id);
    if (
      source &&
      matchesBlockedWords(words, source.displayTitle, source.snippet, ...source.categories)
    )
      card.isSensitive = true;
  }
}

async function visibleParty(
  tx: Pick<Tx, 'user' | 'card' | 'wikiParty'>,
  state: PartyState,
  viewerId: string,
) {
  await currentNames(tx, state.players);
  const view = publicParty(state, viewerId);
  const cards = [view.question?.card, view.players.find((p) => p.id === viewerId)?.card].filter(
    (card): card is NonNullable<typeof card> => !!card,
  );
  await applyContentPreferences(tx, viewerId, cards);
  const latest = state.next ? await latestGame(tx, state.next) : null;
  const welcome = !(latest?.state as unknown as PartyState | undefined)?.removed?.includes(
    viewerId,
  );
  return {
    ...view,
    photos: await partyPhotos(tx, state),
    /** The same players are gathering for another game; who came too late for this one can join. */
    next: latest && welcome && isOpenLobby(latest) ? { code: latest.code, by: latest.by } : null,
  };
}

/** Games in a row that one group can play with "Play again" before the trail is lost. */
const MAX_GAMES_IN_A_ROW = 50;

/** The last game of a group that keeps pressing "Play again", or null when it was deleted. */
async function latestGame(tx: Pick<Tx, 'wikiParty'>, first: { code: string; by: string }) {
  let at = first;
  for (let i = 0; i < MAX_GAMES_IN_A_ROW; i += 1) {
    const row = await tx.wikiParty.findUnique({
      where: { code: at.code },
      select: { code: true, status: true, expiresAt: true, memberIds: true, state: true },
    });
    if (!row) return null;
    const next = (row.state as unknown as PartyState).next;
    if (!next) return { ...row, by: at.by };
    at = next;
  }
  return null;
}

const isOpenLobby = (party: { status: string; expiresAt: Date }) =>
  party.status === 'lobby' && party.expiresAt.getTime() > Date.now();

/** Every poll carries the photos, so only groups small enough to look through get them. */
const MAX_PARTY_PHOTOS = 30;

async function partyPhotos(tx: Pick<Tx, 'user'>, state: PartyState) {
  if (state.players.length > MAX_PARTY_PHOTOS) return {};
  const rows = await tx.user.findMany({
    where: {
      id: { in: state.players.map((p) => p.id) },
      OR: [{ avatarCardId: { not: null } }, { avatarFrame: { not: null } }],
    },
    select: photoSelect,
  });
  return Object.fromEntries(rows.map((row) => [row.id, toAvatarCardView(row)]));
}

export class BattleError extends Error {
  constructor(
    message: string,
    public status = 409,
    /** Copies refused because there is nothing to ask about them yet. */
    public noQuiz?: string[],
  ) {
    super(message);
  }
}

function requireRule(condition: unknown, message: string, status = 409): asserts condition {
  if (!condition) throw new BattleError(message, status);
}

function noQuizMessage(titles: string[]): string {
  const names = titles.map((title) => `“${title}”`);
  const last = names.pop()!;
  return names.length
    ? `${names.join(', ')} and ${last} have no quiz questions yet. Choose other cards for now.`
    : `${last} has no quiz questions yet. Choose another card for now.`;
}

async function user(tx: Tx, id: string) {
  const player = await tx.user.findUnique({
    where: { id },
    select: {
      id: true,
      username: true,
      subscriptionTier: true,
      subscriptionExpiresAt: true,
    },
  });
  requireRule(player, 'Player not found.', 404);
  return player;
}

function quotaWindow(now: Date) {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  return { start, resetsAt: new Date(start.getTime() + BATTLE_EXPIRY_MS).toISOString() };
}

async function quota(tx: Tx, id: string, kind: 'battle' | 'party', now = new Date()) {
  const player = await user(tx, id);
  const { start, resetsAt } = quotaWindow(now);
  const pro = isProTier(player.subscriptionTier, player.subscriptionExpiresAt);
  // Battles against players run by the game are free: only challenges to
  // players count (see `rewardedBotBattlesLeft` for their rewards).
  const used =
    kind === 'battle'
      ? await tx.wikiBattle.count({
          where: { challengerId: id, createdAt: { gte: start }, opponent: { isBot: false } },
        })
      : (await tx.wikiParty.count({ where: { creatorId: id, createdAt: { gte: start } } })) -
        (await tx.wikiParty.count({
          where: {
            creatorId: id,
            createdAt: { gte: start },
            state: { path: ['inherited'], equals: true },
          },
        }));
  const limits = TIER_LIMITS[pro ? 'PRO' : 'FREE'];
  return {
    used,
    limit: kind === 'battle' ? limits.dailyDuels : limits.dailyGroupBattles,
    /** Quick matches that pay coins each day: fewer than the challenges a PRO player may send. */
    paidQuickMatches: limits.dailyPaidBotBattles,
    resetsAt,
  };
}

const emptyFighter = (player: { id: string; username: string }): Fighter => ({
  id: player.id,
  username: player.username,
  deck: [],
  hp: 0,
  maxHp: 0,
  used: [],
});

/**
 * Which move a live battle is waiting on. When it changes, the 24-hour turn
 * clock restarts for whoever owes the new move.
 */
function moveKey(status: string, state: BattleState): string {
  if (status !== 'active') return status;
  return `active:${playerToMove(state)}:${state.pending ? 'defend' : 'attack'}`;
}

/**
 * Closes battles whose turn clock ran out: the idle player loses, or it is a
 * draw if nobody had attacked yet. The hub does it for its own player; the
 * daily job (no `userId`) for everyone, so a win does not wait for one of the
 * two to come back. Returns how many were closed.
 */
export async function settleExpiredBattles({
  userId,
  take = 20,
}: { userId?: string; take?: number } = {}): Promise<{ closed: number; failed: number }> {
  const expired = await prisma.wikiBattle.findMany({
    where: {
      expiresAt: { lte: new Date() },
      status: { in: liveBattle },
      ...(userId ? { OR: [{ challengerId: userId }, { opponentId: userId }] } : {}),
    },
    select: { id: true, challengerId: true },
    orderBy: { expiresAt: 'asc' },
    take,
  });
  let closed = 0;
  let failed = 0;
  for (const { id, challengerId } of expired) {
    try {
      await battleAction(id, userId ?? challengerId, { action: 'read' });
      closed += 1;
    } catch (error) {
      failed += 1;
      console.error('[battles] settling an expired battle failed:', error);
    }
  }
  return { closed, failed };
}

/** A running quiz moves every few seconds; after this long, everyone has left. */
const PARTY_IDLE_MS = 2 * 60_000;

/**
 * Moves on the group battles nobody has open. They only advance when someone
 * looks at them, and until they end, the cards proposed in them stay locked.
 */
export async function settleIdleParties({
  userId,
  take = 20,
}: { userId?: string; take?: number } = {}): Promise<void> {
  const now = new Date();
  const idle = await prisma.wikiParty.findMany({
    where: {
      ...(userId ? { memberIds: { has: userId } } : {}),
      OR: [
        { status: { notIn: terminalParty }, expiresAt: { lte: now } },
        {
          status: { in: ['question', 'reveal'] },
          updatedAt: { lte: new Date(now.getTime() - PARTY_IDLE_MS) },
        },
      ],
    },
    select: { code: true, hostId: true },
    orderBy: { updatedAt: 'asc' },
    take,
  });
  for (const { code, hostId } of idle) {
    try {
      await partyAction(code, userId ?? hostId, { action: 'read' });
    } catch (error) {
      console.error('[battles] settling an idle group battle failed:', error);
    }
  }
}

/** What it takes to show a player's photo. */
const photoSelect = {
  id: true,
  avatarCardId: true,
  avatarFocalX: true,
  avatarFocalY: true,
  avatarFrame: true,
  avatarCard: { select: avatarCardSelect },
} as const;

/** The newest battles the hub lists. */
const HUB_BATTLES = 100;

/**
 * How finished group battles ended for one of their players: their own place, and who came
 * first. Players on the same score share a place, as in the game's final ranking. Nobody came
 * first when nobody scored.
 */
function groupBattleResults(codes: readonly string[], userId: string) {
  return prisma.$queryRaw<
    Array<{ code: string; rank: number | null; winner: string | null; winners: number }>
  >`
    WITH places AS (
      SELECT w."code", p->>'id' AS "playerId", p->>'username' AS "username",
        (p->>'score')::int AS "score",
        RANK() OVER (PARTITION BY w."code" ORDER BY (p->>'score')::int DESC)::int AS "rank"
      FROM "wiki_parties" w CROSS JOIN LATERAL jsonb_array_elements(w."state"->'players') p
      WHERE w."code" = ANY(${[...codes]})
    )
    SELECT "code",
      MAX("rank") FILTER (WHERE "playerId" = ${userId}) AS "rank",
      MIN("username") FILTER (WHERE "rank" = 1 AND "score" > 0) AS "winner",
      (COUNT(*) FILTER (WHERE "rank" = 1 AND "score" > 0))::int AS "winners"
    FROM places GROUP BY "code"
  `;
}

export async function battleHub(userId: string) {
  const now = new Date();
  await Promise.all([settleExpiredBattles({ userId }), settleIdleParties({ userId })]);
  const [battles, parties, challengeQuota, partyQuota, ladder] = await Promise.all([
    prisma.wikiBattle.findMany({
      where: { OR: [{ challengerId: userId }, { opponentId: userId }] },
      select: {
        id: true,
        status: true,
        createdAt: true,
        challenger: { select: { id: true, username: true } },
        opponent: { select: { id: true, username: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: HUB_BATTLES,
    }),
    prisma.wikiParty.findMany({
      where: {
        memberIds: { has: userId },
        // Nobody opened it before its time ran out: over, though never marked so.
        OR: [{ expiresAt: { gt: now } }, { status: { in: terminalParty } }],
      },
      select: { code: true, status: true, memberIds: true, createdAt: true },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    }),
    quota(prisma, userId, 'battle'),
    quota(prisma, userId, 'party'),
    ladderStanding(userId, now).catch((error: unknown) => {
      console.error('[battles] ladder standing failed:', error);
      return null;
    }),
  ]);
  // A battle's full record is about 10 kB and the hub reads this every few seconds, so finished
  // battles send only their winner and running ones only who has to play.
  const live = battles.filter((b) => liveBattle.includes(b.status)).map((b) => b.id);
  const done = battles.filter((b) => b.status === 'completed').map((b) => b.id);
  const playedOut = parties.filter((p) => p.status === 'finished').map((p) => p.code);
  const [states, turns, winners, groupResults] = await Promise.all([
    live.length
      ? prisma.wikiBattle.findMany({
          where: { id: { in: live } },
          select: {
            id: true,
            expiresAt: true,
            challenger: { select: photoSelect },
            opponent: { select: photoSelect },
          },
        })
      : [],
    readTurnStates(live),
    done.length
      ? prisma.$queryRaw<Array<{ id: string; winnerId: string | null; counted: boolean }>>`
          SELECT "id", "state"->>'winnerId' AS "winnerId",
            COALESCE("counted", false) OR "scoredWinnerId" IS NOT NULL AS "counted"
          FROM "wiki_battles"
          WHERE "id" = ANY(${done})
        `
      : [],
    playedOut.length ? groupBattleResults(playedOut, userId) : [],
  ]);
  const resultOf = new Map(groupResults.map(({ code, ...result }) => [code, result]));
  const liveOf = new Map(states.map((row) => [row.id, row]));
  const winnerOf = new Map(winners.map((row) => [row.id, row.winnerId]));
  // Same terms as the profile's "Battles played" (`battle-record.ts`): a battle that ended before
  // anyone attacked counts for nobody, so the history says so instead of showing a plain draw.
  const countedOf = new Map(winners.map((row) => [row.id, row.counted]));
  return {
    battles: withRelated(battles, 'challenger', 'opponent').map((b) => {
      const running = liveOf.get(b.id);
      const state = turns.get(b.id);
      const rival = running?.challenger?.id === userId ? running.opponent : running?.challenger;
      return {
        id: b.id,
        status: b.status,
        opponent: b.challenger.id === userId ? b.opponent.username : b.challenger.username,
        incoming: b.opponent.id === userId,
        yourMove: state ? owesMove(b.status, state, userId) : false,
        winnerId: winnerOf.get(b.id) ?? null,
        /** Finished battles only: false when it ended before anyone attacked. */
        counted: countedOf.get(b.id) ?? true,
        createdAt: b.createdAt.toISOString(),
        /** Only while it runs: when the clock stops, and the opponent's photo. */
        expiresAt: running?.expiresAt.toISOString() ?? null,
        opponentPhoto: rival ? toAvatarCardView(rival) : null,
      };
    }),
    parties: parties.map((p) => ({
      code: p.code,
      status: p.status,
      players: p.memberIds.length,
      createdAt: p.createdAt.toISOString(),
      /** Finished group battles only. */
      result: resultOf.get(p.code) ?? null,
    })),
    quickMatch: botsEnabledFlag(process.env.BOTS_ENABLED),
    challengeQuota,
    partyQuota,
    ladder,
  };
}

/**
 * What a player's battle against a player run by the game, settled now, still
 * gives. Each UTC day, the first `dailyPaidBotBattles` (3, or 6 with PRO) give
 * coins and guild points, the ones up to `dailyDuels` (20 with PRO) only the
 * points, and later ones are practice. Quick matches use no daily challenge,
 * so this keeps them from becoming a coin farm.
 */
async function botBattleReward(
  tx: Tx,
  playerId: string,
  battleId: string,
  now: Date,
): Promise<'full' | 'points' | 'practice'> {
  // Battles finishing at the same moment are counted one after the other.
  await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${playerId} FOR UPDATE`;
  const player = await user(tx, playerId);
  const { start } = quotaWindow(now);
  const pro = isProTier(player.subscriptionTier, player.subscriptionExpiresAt);
  const earlier = await tx.wikiBattle.count({
    where: {
      id: { not: battleId },
      status: 'completed',
      // By finish time: battles started yesterday and won today count for today.
      updatedAt: { gte: start },
      // A battle that ended before any attack paid nothing, so it uses nothing up.
      NOT: { state: { path: ['history'], equals: [] } },
      OR: [
        { challengerId: playerId, opponent: { isBot: true } },
        { opponentId: playerId, challenger: { isBot: true } },
      ],
    },
  });
  const limits = TIER_LIMITS[pro ? 'PRO' : 'FREE'];
  if (earlier < limits.dailyPaidBotBattles) return 'full';
  return earlier < limits.dailyDuels ? 'points' : 'practice';
}

/**
 * Lock the challenger, check their daily challenge quota and store a new
 * pending battle. Shared by friend challenges and quick matches; a battle
 * against a player run by the game uses no daily challenge.
 */
/**
 * Up to this many distinct articles are checked for a free copy before a
 * battle starts. Locks come from live battles and auctions, a handful at most,
 * so a sample this size answers the question without reading a huge binder.
 */
const DECK_CHECK_SAMPLE = 40;

/**
 * True when the player can still build a deck: three different articles with
 * a copy that is not in an auction or another battle. Without it a battle
 * would wait in deck selection until its clock ran out.
 */
export async function canBuildBattleDeck(tx: Tx, userId: string): Promise<boolean> {
  // Prisma's own `distinct` reads every copy and sorts them out afterwards, here in memory.
  const copies = await tx.$queryRaw<Array<{ id: string; cardId: string }>>`
    SELECT DISTINCT ON ("cardId") id, "cardId" FROM user_cards
    WHERE "userId" = ${userId} AND NOT "inAuction"
    ORDER BY "cardId", id
    LIMIT ${DECK_CHECK_SAMPLE}
  `;
  if (copies.length < BATTLE_DECK_CARDS) return false;
  const locked = new Set(
    (
      await collectionLocks(
        tx,
        copies.map((copy) => copy.id),
      )
    )
      .filter((lock) => BATTLE_UNAVAILABLE_LOCKS.includes(lock.reason))
      .map((lock) => lock.userCardId),
  );
  const free = copies.length - locked.size;
  if (free >= BATTLE_DECK_CARDS || locked.size === 0) return free >= BATTLE_DECK_CARDS;
  // Another copy of an article whose first copy is taken serves just as well.
  const spares = await tx.userCard.findMany({
    where: {
      userId,
      inAuction: false,
      id: { notIn: [...locked] },
      cardId: { in: copies.filter((copy) => locked.has(copy.id)).map((copy) => copy.cardId) },
    },
    take: DECK_CHECK_SAMPLE,
    select: { id: true, cardId: true },
  });
  if (spares.length === 0) return false;
  const taken = new Set(
    (
      await collectionLocks(
        tx,
        spares.map((copy) => copy.id),
      )
    )
      .filter((lock) => BATTLE_UNAVAILABLE_LOCKS.includes(lock.reason))
      .map((lock) => lock.userCardId),
  );
  const again = new Set(spares.filter((copy) => !taken.has(copy.id)).map((copy) => copy.cardId));
  return free + again.size >= BATTLE_DECK_CARDS;
}

export async function createPendingBattle(tx: Tx, challengerId: string, opponentId: string) {
  // One lock protects both independent daily creation quotas across requests.
  await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${challengerId} FOR UPDATE`;
  requireRule(await canBuildBattleDeck(tx, challengerId), NEED_CARDS_MESSAGE);
  const against = await tx.user.findUnique({ where: { id: opponentId }, select: { isBot: true } });
  if (against?.isBot) {
    // It answers at once or never: without a deck, the challenge would wait a day for nothing.
    requireRule(
      await canBuildBattleDeck(tx, opponentId),
      'This player has no cards free for a battle right now. Try another one.',
    );
  } else {
    const allowance = await quota(tx, challengerId, 'battle');
    requireRule(
      allowance.used < allowance.limit,
      `Daily challenge limit reached. Resets in ${untilTomorrow()}.`,
      429,
    );
  }
  const [challenger, opponent] = await Promise.all([user(tx, challengerId), user(tx, opponentId)]);
  const state: BattleState = {
    players: [emptyFighter(challenger), emptyFighter(opponent)],
    turnUserId: null,
    quizzes: {},
    pending: null,
    history: [],
    winnerId: null,
    reason: null,
  };
  const battle = await tx.wikiBattle.create({
    data: {
      challengerId,
      opponentId,
      state: json(state),
      expiresAt: new Date(Date.now() + TURN_MS),
    },
    select: { id: true },
  });
  return { id: battle.id };
}

export async function challengeFriend(
  challengerId: string,
  opponentId: string,
): Promise<{ id: string; waiting?: true }> {
  requireRule(challengerId !== opponentId, 'You cannot challenge yourself.', 400);
  return prisma.$transaction(async (tx) => {
    // The lock a block takes: a challenge sent at the same moment cannot survive it.
    await lockPlayerPair(tx, challengerId, opponentId);
    const allowed = await contactAllowed(challengerId, opponentId, 'challenge', tx);
    if (!allowed.ok) throw new BattleError(allowed.message, allowed.status);
    // Either one's unanswered challenge is the same battle: open it instead of stacking another.
    const waiting = await tx.wikiBattle.findFirst({
      where: {
        status: 'pending',
        expiresAt: { gt: new Date() },
        OR: [
          { challengerId, opponentId },
          { challengerId: opponentId, opponentId: challengerId },
        ],
      },
      select: { id: true },
    });
    if (waiting) return { id: waiting.id, waiting: true };
    return createPendingBattle(tx, challengerId, opponentId);
  });
}

/**
 * Forfeit the battles a player is about to leave behind, so their opponents get the win.
 * Returns those opponents: the battle itself goes with the account, so they need to be told.
 */
export async function forfeitLiveBattles(userId: string): Promise<string[]> {
  const live = await prisma.wikiBattle.findMany({
    where: {
      status: { in: ['deck_selection', 'active'] },
      OR: [{ challengerId: userId }, { opponentId: userId }],
    },
    select: { id: true, challengerId: true, opponentId: true },
  });
  const winners: string[] = [];
  for (const { id, challengerId, opponentId } of live) {
    try {
      // First let a clock that ran out settle the battle: that result stands.
      let view = await battleAction(id, userId, { action: 'read' });
      if (liveBattle.includes(view.status))
        view = await battleAction(id, userId, { action: 'forfeit' });
      const rival = challengerId === userId ? opponentId : challengerId;
      if (view.winnerId === rival) winners.push(rival);
    } catch (error) {
      // It can end by itself in the meantime.
      if (!(error instanceof BattleError)) throw error;
    }
  }
  return winners;
}

/** Hand a player's running group battles to someone else in them: they end with their host's account. */
export async function handOverParties(tx: Tx, userId: string): Promise<void> {
  const parties = await tx.wikiParty.findMany({
    where: {
      status: { in: ['lobby', 'question', 'reveal'] },
      OR: [{ hostId: userId }, { creatorId: userId }, { memberIds: { has: userId } }],
    },
    select: { id: true, hostId: true, creatorId: true, memberIds: true, status: true, state: true },
  });
  for (const party of parties) {
    // Another member may have deleted their account during the game: only a player still there can host.
    const others = party.memberIds.filter((id) => id !== userId);
    const heir =
      party.hostId === userId
        ? (await tx.user.findFirst({ where: { id: { in: others } }, select: { id: true } }))?.id
        : party.hostId;
    if (!heir) continue;
    const state = party.state as unknown as PartyState;
    await tx.wikiParty.update({
      where: { id: party.id },
      data: {
        hostId: heir,
        ...(party.creatorId === userId ? { creatorId: heir } : {}),
        state: json({
          ...state,
          ...(party.creatorId === userId ? { inherited: true } : {}),
          ...(party.status === 'lobby'
            ? { players: state.players.filter((p) => p.id !== userId) }
            : {}),
        }),
        ...(party.status === 'lobby' ? { memberIds: others } : {}),
      },
    });
  }
}

const cardSelect = {
  isSensitive: true,
  categories: true,
  id: true,
  displayTitle: true,
  wikiTitle: true,
  imageUrl: true,
  customImageUrl: true,
  rarity: true,
  atk: true,
  def: true,
  snippet: true,
  extract: true,
} as const;

function cardFace(
  card: {
    id: string;
    displayTitle: string;
    wikiTitle: string;
    imageUrl: string | null;
    customImageUrl: string | null;
    rarity: BattleCard['rarity'];
    atk: number;
    def: number;
    snippet: string;
    extract: string;
    isSensitive?: boolean;
    categories?: string[];
  },
  copyId: string,
): BattleCard {
  return {
    isSensitive: card.isSensitive ?? false,
    categories: card.categories ?? [],
    copyId,
    id: card.id,
    title: card.displayTitle,
    wikiTitle: card.wikiTitle,
    image: resolveCardImage(card).url,
    rarity: card.rarity,
    atk: card.atk,
    def: card.def,
    snippet: (card.extract || card.snippet).slice(0, 5000),
    description: card.snippet.slice(0, 200),
  };
}

/** Cards drawn per tier when a group's proposals leave questions to fill. */
const FILLER_CARDS_PER_TIER = 30;

/**
 * Random Legendary and Ultra Rare cards: subjects a whole group can have heard
 * of. Drawn from the pack slots, so every game gets others; the first rows of
 * the table gave every group the same few hundred articles.
 */
async function wellKnownCards(tx: Pick<Tx, 'packDrawCounter' | 'packDrawSlot'>) {
  const counters = await tx.packDrawCounter.findMany({
    where: { rarity: { in: ['ULTRA_RARE', 'LEGENDARY'] }, nextSlot: { gt: 0 } },
  });
  if (!counters.length) return [];
  const slots = await tx.packDrawSlot.findMany({
    where: {
      OR: counters.map(({ rarity, nextSlot }) => ({
        rarity,
        slot: { in: Array.from({ length: FILLER_CARDS_PER_TIER }, () => randomInt(nextSlot)) },
      })),
      card: { snippet: { not: '' }, isSensitive: false },
    },
    select: { card: { select: cardSelect } },
  });
  const cards = slots.map((slot) => slot.card);
  for (let i = cards.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return cards;
}

/** Articles drawn per tier to borrow wrong options from. */
const OTHER_ARTICLES_PER_TIER = 15;

/**
 * Random articles whose descriptions and topics serve as wrong options (see
 * `articleQuestions`), read by primary key from the pack slots. They weigh 100 kB,
 * so the battles that start within a minute share them. Best effort: without
 * them a card is asked fewer kinds of question.
 */
async function otherArticles(): Promise<QuestionArticle[]> {
  try {
    return await cachedBoard('other-articles', Date.now(), 60_000, drawOtherArticles);
  } catch (error) {
    console.error('[wiki-battles] articles for wrong options failed:', error);
    return [];
  }
}

async function drawOtherArticles(): Promise<QuestionArticle[]> {
  const counters = await prisma.packDrawCounter.findMany({ where: { nextSlot: { gt: 0 } } });
  if (!counters.length) return [];
  const drawn = counters.flatMap(({ rarity, nextSlot }) =>
    [...new Set(Array.from({ length: OTHER_ARTICLES_PER_TIER }, () => randomInt(nextSlot)))].map(
      (slot) => ({ rarity, slot }),
    ),
  );
  return prisma.$queryRaw<QuestionArticle[]>`
      SELECT c."displayTitle" AS title,
        LEFT(COALESCE(NULLIF(c.extract, ''), c.snippet), 600) AS snippet,
        c.snippet AS description, c.categories
      FROM unnest(${drawn.map((one) => one.rarity)}::"Rarity"[], ${drawn.map((one) => one.slot)}::int[])
        AS drawn(rarity, slot)
      JOIN pack_draw_slots s ON s.rarity = drawn.rarity AND s.slot = drawn.slot
      JOIN cards c ON c.id = s."cardId"
      WHERE NOT c."isSensitive"
    `;
}

/** A deck lock never waits longer than this for Wikipedia. */
const DECK_TEXT_WAIT_MS = 4_000;

/** Wrong options for both decks: the chosen copies and the cards already locked in. */
async function deckRelated(
  id: string,
  viewerId: string,
  copyIds: string[],
): Promise<Map<string, string[]>> {
  try {
    const [copies, battle] = await Promise.all([
      prisma.userCard.findMany({
        where: { id: { in: copyIds.slice(0, 3) }, userId: viewerId },
        select: { cardId: true },
      }),
      prisma.wikiBattle.findUnique({
        where: { id },
        select: { challengerId: true, opponentId: true, state: true },
      }),
    ]);
    // Only a player of this battle may have its cards read.
    if (!battle || ![battle.challengerId, battle.opponentId].includes(viewerId)) return new Map();
    const locked = (battle.state as unknown as BattleState).players.flatMap((p) => p.deck);
    return relatedDescriptions([
      ...new Set([...copies.map((c) => c.cardId), ...locked.map((c) => c.id)]),
    ]);
  } catch (error) {
    console.error('[wiki-battles] related articles failed:', error);
    return new Map();
  }
}

/**
 * Longer article text, by card id, for the chosen cards whose summary is too
 * short to make a quiz question. A new player only has a handful of cards, so
 * a refused one can leave them without a deck. Best effort, like the links.
 */
async function longerTexts(
  userId: string,
  copyIds: string[],
  others: readonly QuestionArticle[],
): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  try {
    const copies = await prisma.userCard.findMany({
      where: { id: { in: copyIds.slice(0, 3) }, userId },
      select: { id: true, card: { select: cardSelect } },
    });
    const short = copies.filter(
      (copy) => !articleQuestions(cardFace(copy.card, copy.id), Math.random, 1, others).length,
    );
    if (!short.length) return texts;
    await waitForWikipedia(
      () =>
        Promise.all(
          short.map(async ({ card }) => {
            const text = await getArticlePlainText(card.wikiTitle);
            // Section headings are not sentences.
            texts.set(card.id, text.replace(/^=+.*=+$/gm, '').slice(0, 5000));
          }),
        ),
      DECK_TEXT_WAIT_MS,
      [],
    );
  } catch (error) {
    console.error('[wiki-battles] longer article text failed:', error);
  }
  return texts;
}

async function ownedCards(
  tx: Tx,
  userId: string,
  ids: string[],
  recordId: string,
): Promise<BattleCard[]> {
  await lockUserCardRows(tx, ids);
  requireRule(
    !(await hasBattleLockedCopy(tx, ids, recordId)),
    'A selected card is already in another battle.',
  );
  const copies = await tx.userCard.findMany({
    where: { id: { in: ids } },
    select: { id: true, userId: true, inAuction: true, card: { select: cardSelect } },
  });
  const auction = await tx.auction.findFirst({
    where: { userCardId: { in: ids }, status: 'ACTIVE' },
    select: { userCardId: true },
  });
  const titles = (list: typeof copies) => list.map((c) => c.card.displayTitle).join(', ');
  const gone = copies.filter(
    (c) => c.userId === userId && (c.inAuction || c.id === auction?.userCardId),
  );
  requireRule(
    gone.length === 0,
    gone.length > 1
      ? `These cards are in an auction now: ${titles(gone)}. Choose others.`
      : `${titles(gone)} is in an auction now. Choose another card.`,
    403,
  );
  const left = copies.filter((c) => c.userId !== userId);
  requireRule(
    left.length === 0,
    left.length > 1
      ? `These cards are no longer in your collection: ${titles(left)}. Choose others.`
      : `${titles(left)} is no longer in your collection. Choose another card.`,
    403,
  );
  requireRule(
    !auction && copies.length === ids.length,
    'Choose available cards from your own collection.',
    403,
  );
  // Changes nothing, on purpose: a sale, trade or discard waiting for these copies then starts
  // again and sees the battle, instead of going by what it read before the wait.
  await tx.userCard.updateMany({ where: { id: { in: ids } }, data: { inAuction: false } });
  return ids.map((id) => {
    const copy = copies.find((c) => c.id === id)!;
    return cardFace(copy.card, id);
  });
}

/**
 * Quizzes are built when both decks lock, before the model has written this
 * battle's questions (see trivia-on-demand.ts). When the defender opens the
 * first one, the quiz is drawn again: questions they have never seen, else
 * the ones the game built.
 */
async function freshQuiz(
  card: BattleCard,
  quiz: BattleQuizQuestion[],
  defenderId: string,
  random: () => number,
  tx: Tx,
): Promise<BattleQuizQuestion[]> {
  const count = tacticalQuestionsForRarity(card.rarity);
  const trivia = (await loadTriviaQuizzes([card.id], count, random, defenderId, tx)).get(card.id);
  if (!trivia?.length) return quiz;
  const built = quiz.filter((q) => !q.id.startsWith('trivia-') && !LAST_RESORT_IDS.has(q.id));
  return withTrivia(trivia, built, count);
}

/** Gives the model a few seconds to finish the questions a defender is about to open. */
async function waitForDefenseQuiz(id: string, viewerId: string, copyId: string): Promise<void> {
  const battle = await prisma.wikiBattle.findUnique({ where: { id }, select: { state: true } });
  const state = battle?.state as unknown as BattleState | undefined;
  const pending = state?.pending;
  if (!pending || pending.attackerId === viewerId || pending.cardId !== copyId) return;
  if (pending.openedAt || pending.answers.length) return;
  const players = state.players;
  if (!players.some((p) => p.id === viewerId && !p.isBot)) return;
  const card = players.flatMap((p) => p.deck).find((c) => c.copyId === copyId);
  if (card) await waitForTrivia(card.id, viewerId);
}

export type BattleAction =
  | { action: 'read' | 'accept' | 'withdraw_invite' | 'decline' | 'forfeit' }
  | { action: 'submit_deck'; cardIds: string[] }
  | { action: 'submit_attack' | 'open_question'; cardId: string }
  | { action: 'submit_single_answer'; cardId: string; questionId: string; answer: number }
  | { action: 'react'; turn: number; reaction: number };

/** What one of its two players is sent of a battle. */
async function battleView(
  tx: Pick<Tx, '$queryRaw' | 'user' | 'card'>,
  id: string,
  viewerId: string,
  battle: {
    status: string;
    state: BattleState;
    deadline: Date;
    rating: BattleRatingResult | null;
    now: number;
  },
): Promise<BattleView> {
  const { status, state, deadline, rating, now } = battle;
  const past = status === 'completed' ? await winsBetween(tx, state.players) : [];
  const wins = state.players.map((p) => past.find((row) => row.winnerId === p.id)?.wins ?? 0);
  const publicState = publicBattle(
    state,
    status === 'deck_selection' ? { hideOpponentDecksFor: viewerId } : {},
  );
  await applyContentPreferences(tx, viewerId, [
    ...publicState.players.flatMap((p) => p.deck),
    ...publicState.history.map((turn) => turn.card),
  ]);
  return {
    ...publicState,
    id,
    status,
    expiresAt: deadline.toISOString(),
    headToHead: wins as [number, number],
    serverTime: now,
    rating,
  };
}

/**
 * The battle as it stands, or null when its clock has something to settle. A battle left open
 * asks every two seconds, and nearly always nothing moved: that needs neither a transaction
 * nor the lock a player's answer would then wait for.
 */
async function battleAtRest(id: string, viewerId: string): Promise<BattleView | null> {
  const battle = await prisma.wikiBattle.findUnique({
    where: { id },
    select: {
      challengerId: true,
      opponentId: true,
      status: true,
      state: true,
      rating: true,
      expiresAt: true,
    },
  });
  requireRule(battle, 'Battle not found.', 404);
  requireRule(
    [battle.challengerId, battle.opponentId].includes(viewerId),
    'This battle is private.',
    403,
  );
  const state = battle.state as unknown as BattleState;
  const now = Date.now();
  if (battle.expiresAt.getTime() <= now && liveBattle.includes(battle.status)) return null;
  if (battle.status === 'active' && expireDefense(state, now).changed) return null;
  await currentNames(prisma, state.players);
  return battleView(prisma, id, viewerId, {
    status: battle.status,
    state,
    deadline: battle.expiresAt,
    rating: (battle.rating ?? null) as BattleRatingResult | null,
    now,
  });
}

export async function battleAction(
  id: string,
  viewerId: string,
  input: BattleAction,
): Promise<BattleView> {
  if (input.action === 'read') {
    const view = await battleAtRest(id, viewerId);
    if (view) return view;
  }
  if (input.action === 'open_question') await waitForDefenseQuiz(id, viewerId, input.cardId);
  // Read before the transaction, side by side: the trending list and the longer texts may need
  // network calls.
  const locksDeck = input.action === 'submit_deck';
  const [{ others, longer }, trending, related] = locksDeck
    ? await Promise.all([
        otherArticles().then(async (others) => ({
          others,
          longer: await longerTexts(viewerId, input.cardIds, others),
        })),
        trendingTitleKeys(),
        deckRelated(id, viewerId, input.cardIds),
      ])
    : [
        { others: [], longer: new Map<string, string>() },
        new Set<string>(),
        new Map<string, string[]>(),
      ];
  // Two battles between the same players can end together and lock both in opposite order.
  const view = await retryOnConflict(() =>
    prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "wiki_battles" WHERE "id" = ${id} FOR UPDATE`;
        const battle = await tx.wikiBattle.findUnique({ where: { id } });
        requireRule(battle, 'Battle not found.', 404);
        requireRule(
          [battle.challengerId, battle.opponentId].includes(viewerId),
          'This battle is private.',
          403,
        );
        const state = battle.state as unknown as BattleState;
        await currentNames(tx, state.players);
        let status = battle.status;
        let changed = false;
        let pay = false;
        let reacted = false;
        let rating = (battle.rating ?? null) as BattleRatingResult | null;
        const now = Date.now();
        let deadline = battle.expiresAt;
        const moveBefore = moveKey(status, state);
        const expired = battle.expiresAt.getTime() <= now && liveBattle.includes(status);
        if (!expired && status === 'active') {
          // A question left open past its clock counts as a wrong answer.
          const timeout = expireDefense(state, now);
          changed ||= timeout.changed;
          if (timeout.ended) {
            status = 'completed';
            pay = true;
          }
        }
        if (expired) {
          // The player who owed the move let their 24 hours run out.
          const timeout = settleTurnTimeout(state, status);
          status = timeout.status;
          pay = timeout.pay;
          changed = true;
        } else if (input.action === 'react') {
          reacted = reactInBattle(state, status, viewerId, input.turn, input.reaction);
        } else if (input.action !== 'read') {
          const me = state.players.find((p) => p.id === viewerId)!;
          const other = state.players.find((p) => p.id !== viewerId)!;
          if (input.action === 'accept') {
            requireRule(
              status === 'pending' && viewerId === battle.opponentId,
              'Only the invited player can accept a pending challenge.',
            );
            // The challenge waits while they open a pack.
            requireRule(await canBuildBattleDeck(tx, viewerId), NEED_CARDS_MESSAGE);
            status = 'deck_selection';
          } else if (input.action === 'withdraw_invite' || input.action === 'decline') {
            requireRule(status === 'pending', 'The challenge is no longer pending.');
            requireRule(
              input.action === 'decline'
                ? viewerId === battle.opponentId
                : viewerId === battle.challengerId,
              'You cannot cancel this invitation.',
              403,
            );
            status = 'cancelled';
          } else if (input.action === 'forfeit') {
            requireRule(
              ['deck_selection', 'active'].includes(status),
              'This battle has already ended.',
            );
            state.winnerId = other.id;
            state.reason = 'forfeit';
            state.pending = null;
            state.quizzes = {};
            state.turnUserId = null;
            status = 'completed';
            pay = true;
          } else if (input.action === 'submit_deck') {
            requireRule(
              status === 'deck_selection' && me.deck.length === 0,
              'Your deck is already locked or selection is closed.',
            );
            requireRule(
              input.cardIds.length === 3 && new Set(input.cardIds).size === 3,
              'Choose exactly three distinct card copies.',
              400,
            );
            const owned = await ownedCards(tx, viewerId, input.cardIds, id);
            requireRule(
              new Set(owned.map((card) => card.id)).size === owned.length,
              'A deck needs three different articles: two copies of one card cannot both play.',
              400,
            );
            const deck = owned.map((card) => {
              const title = card.wikiTitle ?? card.title;
              return {
                ...card,
                snippet: longer.get(card.id) || card.snippet,
                ...(!card.isSensitive && trending.has(trendingKey(title))
                  ? { trending: true }
                  : {}),
              };
            });
            const deckTrivia = await loadTriviaQuizzes(
              deck.map((card) => card.id),
              MAX_DUEL_QUESTIONS,
              random,
              null,
              tx,
            );
            // One question per article sentence keeps answers from leaking, so a very short
            // summary can give none. Its trivia is written from the full article in the
            // background, when the day's budget allows it.
            const noQuiz = deck.filter((card) => {
              const count = tacticalQuestionsForRarity(card.rarity);
              return !withTrivia(
                deckTrivia.get(card.id),
                articleQuestions({ ...card, related: related.get(card.id) }, random, count, others),
                count,
              ).length;
            });
            if (noQuiz.length) {
              requestTriviaFor(
                noQuiz.map((card) => card.id),
                { viewerId: other.id },
              );
              // All of them at once: the player picks again only one time.
              throw new BattleError(
                noQuizMessage(noQuiz.map((card) => card.title)),
                409,
                noQuiz.map((card) => card.copyId),
              );
            }
            me.deck = deck;
            me.maxHp = deck.reduce((sum, c) => sum + c.def, 0);
            me.hp = me.maxHp;
            requireRule(me.maxHp > 0, 'Your deck must have some defense.', 400);
            if (other.deck.length === 3) {
              // A deck's questions are answered by the other player, so each
              // deck is picked against its opponent's history: unseen first.
              await Promise.all(
                state.players.map(async (player) => {
                  const opponent = state.players.find((p) => p.id !== player.id);
                  const counts = new Map(
                    player.deck.map((card) => [card.id, tacticalQuestionsForRarity(card.rarity)]),
                  );
                  const trivia = await loadTriviaQuizzes(
                    player.deck.map((card) => card.id),
                    (cardId) => counts.get(cardId) ?? 0,
                    random,
                    opponent?.id,
                    tx,
                  );
                  for (const card of player.deck) {
                    const count = tacticalQuestionsForRarity(card.rarity);
                    state.quizzes[card.copyId] = withTrivia(
                      trivia.get(card.id),
                      articleQuestions(
                        { ...card, related: related.get(card.id) },
                        random,
                        count,
                        others,
                      ),
                      count,
                    );
                  }
                }),
              );
              forgetArticles(state);
              status = 'active';
              state.turnUserId = state.players[randomInt(2)]!.id;
            }
          } else if (input.action === 'submit_attack') {
            requireRule(
              status === 'active' && state.turnUserId === viewerId && !state.pending,
              'It is not your attack turn.',
            );
            requireRule(
              me.deck.some((c) => c.copyId === input.cardId) && !me.used.includes(input.cardId),
              'Choose an unused card in your deck.',
            );
            state.pending = {
              cardId: input.cardId,
              attackerId: viewerId,
              answers: [],
              openedAt: null,
            };
          } else if (input.action === 'open_question') {
            const pending = state.pending;
            requireRule(
              status === 'active' && pending && pending.attackerId !== viewerId,
              'There is no attack for you to defend.',
            );
            requireRule(pending.cardId === input.cardId, 'This attack has already ended.');
            // Drawn now, so that the questions written for this battle are in. A player run by
            // the game has already picked its answers, so its questions stay.
            if (!me.isBot && !pending.answers.length && !pending.openedAt) {
              const card = other.deck.find((c) => c.copyId === pending.cardId)!;
              const quiz = state.quizzes[pending.cardId] ?? [];
              const fresh = await freshQuiz(card, quiz, viewerId, random, tx);
              state.quizzes[pending.cardId] = fresh;
              await markTriviaSeen(viewerId, fresh, tx);
            }
            // Opening twice keeps the first clock: reloading never buys time.
            pending.openedAt ??= now;
          } else if (input.action === 'submit_single_answer') {
            const pending = state.pending;
            requireRule(
              status === 'active' && pending && pending.attackerId !== viewerId,
              'There is no attack for you to defend.',
            );
            requireRule(pending.cardId === input.cardId, 'This attack has already ended.');
            const quiz = state.quizzes[pending.cardId]!;
            const existing = pending.answers.find((a) => a.questionId === input.questionId);
            if (!existing) {
              const q = quiz[pending.answers.length];
              requireRule(q && q.id === input.questionId, 'Answer the current question.');
              requireRule(pending.openedAt, 'Open the question first.');
              requireRule(
                Number.isInteger(input.answer) &&
                  input.answer >= TIMED_OUT &&
                  input.answer < q.options.length,
                'Invalid answer.',
                400,
              );
              pending.answers.push({
                questionId: q.id,
                submitted: input.answer,
                correctOption: q.answerIndex,
              });
              pending.openedAt = null;
              if (resolveDefense(state)) {
                status = 'completed';
                pay = true;
              }
            }
          }
          changed = true;
        }
        if (!expired && liveBattle.includes(status) && moveKey(status, state) !== moveBefore)
          deadline = new Date(now + TURN_MS);
        if (pay) {
          // Players run by the game earn no coins: their rewards would only
          // mint coins nobody plays with (see lib/bots.ts).
          const bots = new Set(
            (
              await tx.user.findMany({
                where: { id: { in: state.players.map((p) => p.id) }, isBot: true },
                select: { id: true },
              })
            ).map((row) => row.id),
          );
          // Against a player run by the game, a player's battles past their
          // daily paid ones earn guild points only, then nothing (practice).
          if (bots.size === 1) {
            const player = state.players.find((p) => !bots.has(p.id))!;
            const reward = await botBattleReward(tx, player.id, id, new Date(now));
            if (reward === 'practice') state.practice = [player.id];
            if (reward === 'points') state.scoreOnly = [player.id];
          } else if (bots.size === 0) {
            // The same two players past their first battles of the day, or
            // either one past the daily total: a share of the coins, then
            // none, and no points either way.
            const [first, second] = state.players;
            const reward = await playerBattlePay(tx, [first.id, second.id], id, new Date(now));
            if (reward !== 'full') state.practice = [first.id, second.id];
            if (reward === 'reduced') state.reducedPay = true;
          }
          const practice = new Set(state.practice ?? []);
          // The match row lock and balance updates make settlement exactly once.
          for (const p of [...state.players].sort((a, b) => a.id.localeCompare(b.id))) {
            const coins = bots.has(p.id) ? 0 : paidBattleCoins(state, p.id);
            if (coins === 0) continue;
            await tx.user.update({
              where: { id: p.id },
              select: { id: true },
              data: { coins: { increment: coins }, coinReason: coinReason('battle', id) },
            });
          }
          // A battle whose clock ran out counts for the week and the season it ran out in, however
          // late the daily job closes it.
          const endedAt = expired ? battle.expiresAt : new Date(now);
          // The winner's guild and the weekly players board score the win, on
          // the same terms as its coins: no points for a forfeit before the
          // first attack, and none for players run by the game.
          const winnerId = state.winnerId;
          if (
            winnerId &&
            !bots.has(winnerId) &&
            !practice.has(winnerId) &&
            battleCoins(state, winnerId) > 0
          )
            await recordGuildActivity(
              tx,
              winnerId,
              `wikibattle:${id}`,
              'BATTLE',
              state.players.some((p) => p.id !== winnerId && bots.has(p.id))
                ? BOT_WIN_GUILD_POINTS
                : WIKI_BATTLE_GUILD_POINTS,
              endedAt,
            );
          rating = await applyBattleRating(tx, id, state, endedAt);
        }
        // A battle given up while decks were being chosen still holds its articles.
        if (['completed', 'cancelled'].includes(status)) forgetArticles(state);
        if (changed || reacted)
          await tx.wikiBattle.update({
            where: { id },
            data: {
              // A reaction is not a move: lists and notices keep the time of the last one.
              ...(changed ? {} : { updatedAt: battle.updatedAt }),
              status,
              state: json(state),
              expiresAt: deadline,
              cardIds: ['deck_selection', 'active'].includes(status)
                ? state.players.flatMap((p) => p.deck.map((c) => c.copyId))
                : [],
              ...(pay && rating
                ? { rating: json(rating), ratingSeason: rating.rated ? rating.season : null }
                : {}),
            },
          });
        return battleView(tx, id, viewerId, { status, state, deadline, rating, now });
      },
      { timeout: 15_000 },
    ),
  );
  // The model writes the questions of this battle now, for the player who will answer them:
  // nobody reads the ones a player run by the game answers. Asked again when the card attacks,
  // for a run that failed; it does nothing when they are there.
  const defender = view.players.find((p) => p.id !== viewerId)!;
  if (!defender.isBot && (locksDeck || input.action === 'submit_attack')) {
    const deck = view.players.find((p) => p.id === viewerId)!.deck;
    const cards = locksDeck ? deck : deck.filter((c) => c.copyId === view.pending?.cardId);
    requestTriviaFor(
      cards.map((card) => card.id),
      { viewerId: defender.id },
    );
  }
  return view;
}

/**
 * Opens a waiting room, or goes back to the one the host left before anyone came: each new one
 * counts for the day, and invitations already sent lead to the old one.
 */
export async function createParty(hostId: string): Promise<{ code: string }> {
  const empty = await prisma.wikiParty.findFirst({
    where: {
      hostId,
      status: 'lobby',
      memberIds: { equals: [hostId] },
      expiresAt: { gt: new Date(Date.now() + 60 * 60 * 1000) },
    },
    orderBy: { createdAt: 'desc' },
    select: { code: true, state: true },
  });
  // A player removed from that room could not come to this one.
  if (empty && !(empty.state as unknown as PartyState).removed?.length) return { code: empty.code };
  return (await openParty(hostId))!;
}

/**
 * "Play again" at the end of a group battle: the first player to press it opens the next waiting
 * room, and the others land in that same one, with no code to send round.
 */
export async function playAgain(code: string, userId: string): Promise<{ code: string }> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const played = await prisma.wikiParty.findUnique({
      where: { code },
      select: { status: true, memberIds: true },
    });
    requireRule(played, 'No group with that code.', 404);
    requireRule(played.memberIds.includes(userId), 'You did not play in this group.', 403);
    requireRule(played.status === 'finished', 'This game is not over yet.');
    const latest = await latestGame(prisma, { code, by: '' });
    if (latest && latest.code !== code) {
      if (isOpenLobby(latest)) {
        await partyAction(latest.code, userId, { action: 'join' });
        return { code: latest.code };
      }
      requireRule(
        latest.status === 'lobby' || terminalParty.includes(latest.status),
        'Your group has already started its next game.',
      );
    }
    const opened = await openParty(userId, latest?.code ?? code);
    if (opened) return opened;
    // Someone else of the group opened it a moment earlier: join theirs.
  }
  throw new BattleError('Could not open the next game. Please try again.', 503);
}

/** A new waiting room, or null when the game it follows already has a next one. */
async function openParty(hostId: string, after?: string): Promise<{ code: string } | null> {
  // Drawn now, not at the start, so their trivia is written while the group gathers.
  // Best effort: the start draws its own when there are none.
  const filler = await wellKnownCards(prisma)
    .then((cards) => cards.slice(0, PARTY_QUESTIONS).map((card) => card.id))
    .catch((error: unknown) => {
      console.error('[wiki-battles] drawing cards for a group failed:', error);
      return [];
    });
  const party = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${hostId} FOR UPDATE`;
    if (after)
      await tx.$queryRaw`SELECT "id" FROM "wiki_parties" WHERE "code" = ${after} FOR UPDATE`;
    const previous = after
      ? await tx.wikiParty.findUnique({
          where: { code: after },
          select: { state: true, updatedAt: true },
        })
      : null;
    const previousState = previous?.state as unknown as PartyState | undefined;
    if (previousState?.next) return null;
    const allowance = await quota(tx, hostId, 'party');
    requireRule(
      allowance.used < allowance.limit,
      after
        ? 'You have opened all your groups for today. Another player can press Play again.'
        : `Daily group limit reached. Resets in ${untilTomorrow()}.`,
      429,
    );
    const host = await user(tx, hostId);
    const state: PartyState = {
      players: [{ id: host.id, username: host.username, card: null, score: 0 }],
      filler,
      questions: [],
      index: 0,
      phase: 'lobby',
      endsAt: null,
      answers: {},
      reveal: null,
      removed: previousState?.removed,
      length: previousState?.length,
    };
    for (let i = 0; i < 8; i += 1) {
      const code = partyCode(random);
      const created = await tx.wikiParty.createMany({
        data: {
          id: randomUUID(),
          code,
          hostId,
          creatorId: hostId,
          memberIds: [hostId],
          state: json(state),
          expiresAt: new Date(Date.now() + BATTLE_EXPIRY_MS),
        },
        skipDuplicates: true,
      });
      if (!created.count) continue;
      if (previous && previousState)
        await tx.wikiParty.update({
          where: { code: after },
          data: {
            state: json({ ...previousState, next: { code, by: host.username } }),
            // Still the same finished game: it keeps its place in the list.
            updatedAt: previous.updatedAt,
          },
        });
      return { code };
    }
    throw new BattleError('Could not reserve a group code. Please try again.', 503);
  });
  if (party) requestTriviaFor(filler, { viewerId: hostId, count: 1 });
  return party;
}

const REMOVED_FROM_GROUP = 'The host removed you from this group.';

export type PartyAction =
  | { action: 'read' | 'join' | 'leave' }
  | { action: 'start'; length?: number }
  | { action: 'remove'; playerId: string }
  | { action: 'propose'; cardId: string }
  | { action: 'answer'; index: number; answer: number }
  | { action: 'react'; index: number; reaction: number };

/** Wrong options for a game about to start: the proposals and the cards drawn for it. */
async function partyRelated(code: string, viewerId: string): Promise<Map<string, string[]>> {
  try {
    const party = await prisma.wikiParty.findUnique({
      where: { code },
      select: { memberIds: true, state: true },
    });
    const state = party?.state as unknown as PartyState | undefined;
    if (!state || state.phase !== 'lobby' || !party!.memberIds.includes(viewerId)) return new Map();
    const proposed = state.players.flatMap((p) => (p.card ? [p.card.id] : []));
    return relatedDescriptions(
      [...new Set([...proposed, ...(state.filler ?? [])])].slice(0, 2 * PARTY_QUESTIONS),
    );
  } catch (error) {
    console.error('[wiki-battles] related articles failed:', error);
    return new Map();
  }
}

/** The host is in the waiting room, and that was last written down a while ago. */
function hostVisitDue(state: PartyState, hostId: string, viewerId: string, now: number): boolean {
  return (
    state.phase === 'lobby' &&
    viewerId === hostId &&
    now - (state.hostSeenAt ?? 0) >= PARTY_HOST_SEEN_MS
  );
}

export async function partyAction(
  code: string,
  viewerId: string,
  input: PartyAction,
): Promise<PartyView> {
  const arrivedAt = Date.now();
  // Most spectators/players only read. Do not queue 300 polls behind a row lock.
  if (input.action === 'read') {
    const party = await prisma.wikiParty.findUnique({ where: { code } });
    requireRule(party, 'No group with that code.', 404);
    const state = party.state as unknown as PartyState;
    const now = Date.now();
    const deadline = partyDeadline(state);
    const due = deadline !== null && now >= deadline;
    const expired = now >= party.expiresAt.getTime() && !terminalParty.includes(state.phase);
    const noteHost = hostVisitDue(state, party.hostId, viewerId, now);
    if (!due && !expired && !noteHost)
      return {
        ...(await visibleParty(prisma, state, viewerId)),
        code,
        hostId: party.hostId,
        hostAway: partyHostAway(state, now),
        serverTime: now,
      };
  }
  // Read before the transaction, which holds the only connection it may use.
  const others = ['propose', 'start'].includes(input.action) ? await otherArticles() : [];
  const related =
    input.action === 'start' ? await partyRelated(code, viewerId) : new Map<string, string[]>();
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "wiki_parties" WHERE "code" = ${code} FOR UPDATE`;
      const party = await tx.wikiParty.findUnique({ where: { code } });
      requireRule(party, 'No group with that code.', 404);
      const state = party.state as unknown as PartyState;
      // Answers wait in line in a large group: that wait must not close the question on them.
      const now = input.action === 'answer' ? arrivedAt : Date.now();
      let hostId = party.hostId;
      let changed = advanceParty(state, now);
      if (party.expiresAt.getTime() <= now && !terminalParty.includes(state.phase)) {
        state.phase = 'cancelled';
        state.endsAt = null;
        changed = true;
      }
      if (hostVisitDue(state, hostId, viewerId, now)) {
        state.hostSeenAt = now;
        changed = true;
      }
      const me = state.players.find((p) => p.id === viewerId);
      if (input.action !== 'read') {
        if (input.action === 'join') {
          requireRule(!state.removed?.includes(viewerId), REMOVED_FROM_GROUP, 403);
          requireRule(state.phase === 'lobby', 'This group has already started.');
          if (!me) {
            requireRule(state.players.length < PARTY_MAX, 'This group is full (300 players).');
            const player = await user(tx, viewerId);
            state.players.push({ id: player.id, username: player.username, card: null, score: 0 });
          }
        } else {
          requireRule(me, 'Join this group first.', 403);
          if (input.action === 'leave') {
            requireRule(state.phase === 'lobby', 'You can leave while the group is in the lobby.');
            state.players = state.players.filter((p) => p.id !== viewerId);
            if (state.players.length === 0) state.phase = 'cancelled';
            else if (hostId === viewerId) {
              hostId = state.players[0]!.id;
              state.hostSeenAt = now;
            }
          } else if (input.action === 'remove') {
            requireRule(viewerId === hostId, 'Only the host can remove a player.', 403);
            requireRule(state.phase === 'lobby', 'This group has already started.');
            requireRule(input.playerId !== viewerId, 'You are the host of this group.');
            // Pressed twice, or they left a moment earlier: nobody is kept out by surprise.
            if (state.players.some((p) => p.id === input.playerId)) {
              state.players = state.players.filter((p) => p.id !== input.playerId);
              state.removed = [...(state.removed ?? []), input.playerId];
            }
          } else if (input.action === 'react') {
            reactInParty(state, viewerId, input.index, input.reaction);
          } else if (input.action === 'propose') {
            requireRule(state.phase === 'lobby', 'Card proposals are closed.');
            const [card] = await ownedCards(tx, viewerId, [input.cardId], party.id);
            requireRule(card && partyEligible(card.rarity), 'Propose a Rare or higher card.');
            const proposedTrivia = await loadTriviaQuizzes([card.id], 1, random, null, tx);
            requireRule(
              proposedTrivia.has(card.id) || articleQuestions(card, random, 1, others).length > 0,
              'This card is too short to make a question from. Propose another one.',
            );
            // Lobby polls need metadata, not hundreds of full article extracts.
            me.card = { ...card, snippet: '', description: undefined };
          } else if (input.action === 'start' && ['question', 'reveal'].includes(state.phase)) {
            // Someone else pressed Start a moment earlier: the game is on, as asked.
          } else if (input.action === 'start') {
            requireRule(
              viewerId === hostId || partyHostAway(state, now),
              'Only the host can start.',
              403,
            );
            requireRule(
              state.phase === 'lobby' && state.players.length >= PARTY_MIN,
              'At least three players are needed.',
            );
            const length = input.length ?? PARTY_QUESTIONS;
            state.length = length;
            const proposals: Array<{ card: BattleCard; proposedBy: string | null }> =
              state.players.flatMap((p) =>
                p.card ? [{ card: p.card, proposedBy: p.username }] : [],
              );
            for (let i = proposals.length - 1; i > 0; i -= 1) {
              const j = randomInt(i + 1);
              [proposals[i], proposals[j]] = [proposals[j]!, proposals[i]!];
            }
            // One question per article: the first reveal would answer the next ones.
            const pool = proposals
              .filter((p, i) => proposals.findIndex((q) => q.card.id === p.card.id) === i)
              .slice(0, length);
            const proposedArticles = await tx.card.findMany({
              where: { id: { in: pool.map((entry) => entry.card.id) } },
              select: { id: true, snippet: true, extract: true },
            });
            for (const entry of pool) {
              const article = proposedArticles.find((row) => row.id === entry.card.id);
              entry.card = {
                ...entry.card,
                snippet: article ? (article.extract || article.snippet).slice(0, 5000) : '',
                description: article?.snippet.slice(0, 200),
              };
            }
            if (pool.length < length) {
              const drawn = state.filler?.length
                ? await tx.card.findMany({
                    where: { id: { in: state.filler }, isSensitive: false },
                    select: cardSelect,
                  })
                : [];
              const selected = new Set(pool.map((p) => p.card.id));
              const written = await loadTriviaQuizzes(
                drawn.map((card) => card.id),
                1,
                random,
                viewerId,
                tx,
              );
              const plain: PartyState['questions'][number]['card'][] = [];
              const repeats: Array<{ face: (typeof plain)[number]; kind: string }> = [];
              const built = new Map<string, number>();
              const add = (face: (typeof plain)[number]) => {
                if (pool.length >= length || selected.has(face.id)) return;
                pool.push({ card: face, proposedBy: null });
                selected.add(face.id);
              };
              const addAll = (cards: typeof drawn) => {
                for (const card of cards) {
                  const face = cardFace(card, `catalogue:${card.id}`);
                  if (written.get(card.id)?.length) {
                    add(face);
                    continue;
                  }
                  const id = articleQuestions(
                    { ...face, related: related.get(face.id) },
                    random,
                    1,
                    others,
                    built,
                  )[0]?.id;
                  if (!id) continue;
                  const kind = questionKind(id);
                  if (LAST_RESORT_IDS.has(id)) plain.push(face);
                  else if ((built.get(kind) ?? 0) >= partySameKind(length))
                    repeats.push({ face, kind });
                  else {
                    built.set(kind, (built.get(kind) ?? 0) + 1);
                    add(face);
                  }
                }
              };
              addAll(drawn);
              if (pool.length < length) addAll(await wellKnownCards(tx));
              // Then more of the same kinds, the least used one each time, and last the cards
              // with only an easy question.
              while (pool.length < length && repeats.length > 0) {
                const uses = repeats.map(({ kind }) => built.get(kind) ?? 0);
                const [next] = repeats.splice(uses.indexOf(Math.min(...uses)), 1);
                built.set(next!.kind, (built.get(next!.kind) ?? 0) + 1);
                add(next!.face);
              }
              plain.forEach(add);
            }
            const poolTrivia = await loadTriviaQuizzes(
              pool.map((entry) => entry.card.id),
              1,
              random,
              viewerId,
              tx,
            );
            // Fifteen questions built the same way read as one: each card asks the kind
            // the game has used least.
            const asked = new Map<string, number>();
            state.questions = pool.flatMap((entry) => {
              const cached = poolTrivia.get(entry.card.id);
              const quiz = cached?.length
                ? cached
                : articleQuestions(
                    { ...entry.card, related: related.get(entry.card.id) },
                    random,
                    1,
                    others,
                    asked,
                  );
              for (const { id } of quiz)
                asked.set(questionKind(id), (asked.get(questionKind(id)) ?? 0) + 1);
              return quiz.length
                ? [
                    {
                      ...entry,
                      card: { ...publicCard(entry.card), snippet: '' },
                      quiz: quiz[randomInt(quiz.length)]!,
                    },
                  ]
                : [];
            });
            // The host stands for the group: what they have been asked comes round last.
            await markTriviaSeen(
              viewerId,
              state.questions.map((question) => question.quiz),
              tx,
            );
            requireRule(state.questions.length > 0, 'No cards available to generate questions.');
            // The proposals have done their work, and the whole game is saved at every answer.
            for (const p of state.players)
              if (p.card) p.card = { ...publicCard(p.card), snippet: '' };
            state.index = 0;
            hostId = viewerId;
            state.phase = 'question';
            state.endsAt = now + QUESTION_MS;
          } else if (input.action === 'answer') {
            // The last answer closes the question: sent again after a lost reply, it is not late.
            const sentAgain = state.phase === 'reveal' && viewerId in state.answers;
            requireRule(
              (state.phase === 'question' || sentAgain) && state.index === input.index,
              'This question is closed.',
            );
            requireRule(
              Number.isInteger(input.answer) && input.answer >= 0 && input.answer < 4,
              'Invalid answer.',
              400,
            );
            answerInParty(state, viewerId, input.answer, now);
            revealIfAllAnswered(state, now);
          }
        }
        changed = true;
      }
      if (changed)
        await tx.wikiParty.update({
          where: { code },
          data: {
            hostId,
            status: state.phase,
            memberIds: state.players.map((p) => p.id),
            cardIds: terminalParty.includes(state.phase)
              ? []
              : state.players.flatMap((p) => (p.card ? [p.card.copyId] : [])),
            state: json(state),
          },
        });
      return {
        ...(await visibleParty(tx, state, viewerId)),
        code,
        hostId,
        hostAway: partyHostAway(state, now),
        serverTime: now,
      };
    },
    { timeout: 15_000 },
  );
}
