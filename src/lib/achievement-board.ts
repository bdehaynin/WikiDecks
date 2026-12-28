/**
 * lib/achievement-board.ts
 * ---------------------------------------------------------------------------
 * How the Achievements page lays out the catalogue, as pure functions:
 *
 * - each tiered series (Collector, Duelist...) shows one card, its next
 *   tier, with the tiers already claimed counted on it;
 * - cards fall into four groups, in the order a player acts on them:
 *   ready to claim, in progress (closest first), not started, done;
 * - a summary line counts what is claimed, earned and next.
 */

import { ACHIEVEMENT_SERIES } from './achievements';

/** The fields of a progress entry the layout reads. */
export interface BoardEntry {
  code: string;
  name: string;
  category: string;
  rewardWB: number;
  target: number | null;
  series: string | null;
  progress: number;
  percent: number;
  unlocked: boolean;
  claimed: boolean;
}

export type AchievementStatus = 'ready' | 'progress' | 'todo' | 'done';

export interface BoardCard<E extends BoardEntry = BoardEntry> {
  entry: E;
  status: AchievementStatus;
  /** Tier position for a series card; null for a one-off achievement. */
  tier: { index: number; count: number; claimed: number } | null;
  /** Higher tiers of the same series that are ready too. */
  moreReady: number;
}

export function statusOf(entry: BoardEntry): AchievementStatus {
  if (entry.claimed) return 'done';
  if (entry.unlocked) return 'ready';
  return entry.progress > 0 && entry.target !== null ? 'progress' : 'todo';
}

/** One card per one-off achievement and per series, in catalogue order. */
export function boardCards<E extends BoardEntry>(entries: readonly E[]): BoardCard<E>[] {
  const byCode = new Map(entries.map((entry) => [entry.code, entry]));
  const shownSeries = new Set<string>();
  const cards: BoardCard<E>[] = [];
  for (const entry of entries) {
    if (!entry.series) {
      cards.push({ entry, status: statusOf(entry), tier: null, moreReady: 0 });
      continue;
    }
    if (shownSeries.has(entry.series)) continue;
    shownSeries.add(entry.series);
    const tiers = (ACHIEVEMENT_SERIES[entry.series] ?? [])
      .map((code) => byCode.get(code))
      .filter((tier): tier is E => tier !== undefined);
    if (tiers.length === 0) continue;
    const ready = tiers.filter((tier) => statusOf(tier) === 'ready');
    const pick = ready[0] ?? tiers.find((tier) => !tier.claimed) ?? tiers[tiers.length - 1]!;
    cards.push({
      entry: pick,
      status: statusOf(pick),
      tier: {
        index: tiers.indexOf(pick),
        count: tiers.length,
        claimed: tiers.filter((tier) => tier.claimed).length,
      },
      moreReady: Math.max(0, ready.length - 1),
    });
  }
  return cards;
}

export interface BoardGroups<E extends BoardEntry = BoardEntry> {
  ready: BoardCard<E>[];
  progress: BoardCard<E>[];
  todo: BoardCard<E>[];
  done: BoardCard<E>[];
}

/** Cards split by what the player can do with them; closest and easiest goals first. */
export function groupCards<E extends BoardEntry>(cards: readonly BoardCard<E>[]): BoardGroups<E> {
  const groups: BoardGroups<E> = { ready: [], progress: [], todo: [], done: [] };
  for (const card of cards) groups[card.status].push(card);
  groups.progress.sort((a, b) => b.entry.percent - a.entry.percent);
  // Not started: the smallest reward is the easiest goal, so a new player starts with those.
  groups.todo.sort((a, b) => a.entry.rewardWB - b.entry.rewardWB);
  return groups;
}

export interface BoardSummary<E extends BoardEntry = BoardEntry> {
  claimed: number;
  total: number;
  earnedWB: number;
  readyCount: number;
  readyWB: number;
  /** The goal closest to done, to point the player at. */
  next: E | null;
}

export function summarize<E extends BoardEntry>(entries: readonly E[]): BoardSummary<E> {
  let claimed = 0;
  let earnedWB = 0;
  let readyCount = 0;
  let readyWB = 0;
  for (const entry of entries) {
    if (entry.claimed) {
      claimed += 1;
      earnedWB += entry.rewardWB;
    } else if (entry.unlocked) {
      readyCount += 1;
      readyWB += entry.rewardWB;
    }
  }
  const groups = groupCards(boardCards(entries));
  return {
    claimed,
    total: entries.length,
    earnedWB,
    readyCount,
    readyWB,
    next: groups.progress[0]?.entry ?? groups.todo[0]?.entry ?? null,
  };
}
