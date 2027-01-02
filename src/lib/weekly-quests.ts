/**
 * lib/weekly-quests.ts
 *
 * Three quests a week, the same for everyone, that walk a player through
 * the whole game: one to play (battles or boosters), one at the auction
 * house, one with other players. Each pays a few coins, and finishing all
 * three adds a bonus. Unlike achievements they come back every Monday
 * (00:00 UTC, like the guild week), so there is always something small to do.
 *
 * Pure rules only; counting and claiming live in `lib/server/weekly-quests.ts`.
 */

import { guildWeek } from '@/lib/guilds';

export type QuestId =
  | 'win_battles'
  | 'open_boosters'
  | 'bid_auctions'
  | 'list_auction'
  | 'send_trade'
  | 'add_friend'
  | 'sell_auction';

export interface QuestDefinition {
  id: QuestId;
  title: string;
  /** One line on what to do and where. */
  hint: string;
  href: string;
  goal: number;
  coins: number;
}

export const QUESTS: Record<QuestId, QuestDefinition> = {
  win_battles: {
    id: 'win_battles',
    title: 'Win 2 battles',
    hint: 'Quick match finds an opponent in seconds. Only wins that pay WikiCoins count.',
    href: '/battle',
    goal: 2,
    coins: 40,
  },
  open_boosters: {
    id: 'open_boosters',
    title: 'Open 3 packs',
    hint: 'Free packs count too.',
    href: '/pack',
    goal: 3,
    coins: 40,
  },
  bid_auctions: {
    id: 'bid_auctions',
    title: 'Bid on 2 auctions',
    hint: 'Any two auctions from other sellers.',
    href: '/auctions',
    goal: 2,
    coins: 40,
  },
  list_auction: {
    id: 'list_auction',
    title: 'Put a card up for auction',
    hint: 'A spare copy from your collection is perfect.',
    href: '/collection',
    goal: 1,
    coins: 40,
  },
  send_trade: {
    id: 'send_trade',
    title: 'Send a trade offer',
    hint: 'Offer a card to a friend for one you want.',
    href: '/trades',
    goal: 1,
    coins: 40,
  },
  add_friend: {
    id: 'add_friend',
    title: 'Add a friend',
    hint: 'Friends can trade cards with you.',
    href: '/friends',
    goal: 1,
    coins: 40,
  },
  sell_auction: {
    id: 'sell_auction',
    title: 'Sell a card at auction',
    hint: 'Price it fairly and it goes fast.',
    href: '/collection',
    goal: 1,
    coins: 40,
  },
};

/**
 * One slot of each kind per week; each slot alternates between its options.
 * The social slot puts `add_friend` first so the week of 2026-12-14 (an odd
 * week index) keeps the trade quest players already had when this shipped.
 */
const SLOTS: readonly (readonly QuestId[])[] = [
  ['win_battles', 'open_boosters'],
  ['bid_auctions', 'list_auction', 'sell_auction'],
  ['add_friend', 'send_trade'],
];

/** Said of the battle quest while no player run by the game is there for a quick match. */
export const WIN_BATTLES_WITHOUT_QUICK_MATCH =
  'Challenge another player. Only wins that pay WikiCoins count.';

export const QUEST_BONUS_COINS = 60;
/** Claim key of the bonus for finishing all three. */
export const QUEST_BONUS_ID = 'bonus';

const WEEK_MS = 7 * 86_400_000;

export function weekIndex(now = Date.now()): number {
  return Math.floor(guildWeek(now).start.getTime() / WEEK_MS);
}

/** This week's three quests, in slot order. */
export function weeklyQuests(now = Date.now()): QuestDefinition[] {
  const index = weekIndex(now);
  return SLOTS.map((options) => QUESTS[options[index % options.length]!]);
}

export function questDone(quest: QuestDefinition, progress: number): boolean {
  return progress >= quest.goal;
}

/**
 * Whether a player may claim `claimId` this week, given their progress per
 * quest and what they already claimed.
 */
export function canClaimQuest(input: {
  claimId: string;
  quests: readonly QuestDefinition[];
  progress: Partial<Record<QuestId, number>>;
  claimed: readonly string[];
}): 'ok' | 'unknown' | 'not_done' | 'already_claimed' {
  if (input.claimed.includes(input.claimId)) return 'already_claimed';
  if (input.claimId === QUEST_BONUS_ID) {
    const allDone = input.quests.every(
      (q) => input.claimed.includes(q.id) || questDone(q, input.progress[q.id] ?? 0),
    );
    return allDone ? 'ok' : 'not_done';
  }
  const quest = input.quests.find((q) => q.id === input.claimId);
  if (!quest) return 'unknown';
  return questDone(quest, input.progress[quest.id] ?? 0) ? 'ok' : 'not_done';
}

export function questCoins(claimId: string, quests: readonly QuestDefinition[]): number {
  if (claimId === QUEST_BONUS_ID) return QUEST_BONUS_COINS;
  return quests.find((q) => q.id === claimId)?.coins ?? 0;
}
