/**
 * lib/server/coin-history.ts
 * ---------------------------------------------------------------------------
 * A player's own WikiCoins history, newest first: what each movement was, and
 * the card, the friend or the goal it was for. The rows come from the record
 * the database keeps by itself (see `lib/coin-ledger.ts`).
 */

import { achievementByCode } from '@/lib/achievements';
import { coinReasonLabel } from '@/lib/coin-ledger';
import { FIRST_STEPS } from '@/lib/first-steps';
import { getThemedPack } from '@/lib/packs/themed';
import { getRotatingThemeDefinition } from '@/lib/packs/rotation';
import { prisma } from '@/lib/prisma';
import { QUESTS, type QuestId } from '@/lib/weekly-quests';

export const COIN_HISTORY_PAGE = 30;

export interface CoinHistoryLine {
  id: string;
  label: string;
  /** What or who it was for, when that is known. */
  detail: string | null;
  delta: number;
  /** The balance right after it. */
  balance: number;
  createdAt: string;
}

export interface CoinHistoryPage {
  lines: CoinHistoryLine[];
  /** Pass it back for the page before this one; null on the last. */
  before: string | null;
}

/** Said to the player; the owner's own page keeps the wording of the record. */
const PLAYER_LABELS: Record<string, string> = {
  opening: 'Starting balance',
  unlabelled: 'Other',
};

const themeName = (slug: string) =>
  (getThemedPack(slug) ?? getRotatingThemeDefinition(slug))?.name ?? null;

/** Names that need no look-up. */
function knownDetail(reason: string, ref: string): string | null {
  switch (reason) {
    case 'themed_pack':
      return themeName(ref);
    case 'theme_album':
      return themeName(ref.split(':')[1] ?? '');
    case 'collection_set':
      return ref;
    case 'achievement':
      return achievementByCode(ref)?.name ?? null;
    case 'weekly_quest':
      return Object.hasOwn(QUESTS, ref) ? QUESTS[ref as QuestId].title : null;
    case 'first_steps':
      return FIRST_STEPS.find((step) => step.id === ref)?.title ?? null;
    default:
      return null;
  }
}

export async function playerCoinHistory(
  userId: string,
  before: bigint | null,
): Promise<CoinHistoryPage> {
  const rows = await prisma.coinMovement.findMany({
    where: { userId, ...(before === null ? {} : { id: { lt: before } }) },
    orderBy: { id: 'desc' },
    take: COIN_HISTORY_PAGE + 1,
    select: { id: true, delta: true, balance: true, reason: true, ref: true, createdAt: true },
  });
  const page = rows.slice(0, COIN_HISTORY_PAGE);

  const refs = (match: (reason: string) => boolean) => [
    ...new Set(page.flatMap(({ reason, ref }) => (ref && match(reason) ? [ref] : []))),
  ];
  const lotIds = refs((reason) => reason.startsWith('auction_'));
  const tradeIds = refs((reason) => reason === 'trade');
  const battleIds = refs((reason) => reason === 'battle');
  const mine = { OR: [{ senderId: userId }, { receiverId: userId }] };
  const fought = { OR: [{ challengerId: userId }, { opponentId: userId }] };
  const name = { select: { id: true, username: true } };
  const [lots, trades, battles] = await Promise.all([
    lotIds.length
      ? prisma.auction.findMany({
          where: { id: { in: lotIds } },
          select: { id: true, card: { select: { displayTitle: true } } },
        })
      : [],
    tradeIds.length
      ? prisma.trade.findMany({
          where: { id: { in: tradeIds }, ...mine },
          select: { id: true, sender: name, receiver: name },
        })
      : [],
    battleIds.length
      ? prisma.wikiBattle.findMany({
          where: { id: { in: battleIds }, ...fought },
          select: { id: true, challenger: name, opponent: name },
        })
      : [],
  ]);
  const other = (one: { id: string; username: string }, two: { username: string }) =>
    one.id === userId ? two.username : one.username;
  const found = new Map<string, string>([
    ...lots.map((lot) => [lot.id, lot.card.displayTitle] as const),
    ...trades.map((trade) => [trade.id, `With ${other(trade.sender, trade.receiver)}`] as const),
    ...battles.map(
      (battle) => [battle.id, `Against ${other(battle.challenger, battle.opponent)}`] as const,
    ),
  ]);

  return {
    lines: page.map(({ id, delta, balance, reason, ref, createdAt }) => ({
      id: String(id),
      label: PLAYER_LABELS[reason] ?? coinReasonLabel(reason),
      detail: ref ? (found.get(ref) ?? knownDetail(reason, ref)) : null,
      delta,
      balance,
      createdAt: createdAt.toISOString(),
    })),
    before: rows.length > COIN_HISTORY_PAGE ? String(page.at(-1)?.id) : null,
  };
}
