import { describe, expect, it } from 'vitest';
import {
  QUEST_BONUS_COINS,
  QUEST_BONUS_ID,
  QUESTS,
  canClaimQuest,
  questCoins,
  weeklyQuests,
} from './weekly-quests';

const WEDNESDAY = Date.UTC(2026, 11, 16, 12);
const WEEK = 7 * 86_400_000;

describe('weekly quests', () => {
  it('gives everyone the same three quests for the whole week', () => {
    const quests = weeklyQuests(WEDNESDAY);
    expect(quests).toHaveLength(3);
    expect(weeklyQuests(WEDNESDAY + 3 * 86_400_000)).toEqual(quests);
    expect(quests.map((q) => q.id)).toContain('send_trade');
  });

  it('alternates the social quest between a trade offer and a new friend', () => {
    const social = [0, 1, 2, 3].map((i) => weeklyQuests(WEDNESDAY + i * WEEK)[2]!.id);
    expect(social).toEqual(['send_trade', 'add_friend', 'send_trade', 'add_friend']);
  });

  it('changes the play and auction quests from one week to the next', () => {
    const ids = new Set(
      [0, 1, 2, 3, 4, 5].flatMap((i) => weeklyQuests(WEDNESDAY + i * WEEK).map((q) => q.id)),
    );
    expect(ids).toEqual(new Set(Object.keys(QUESTS)));
  });

  it('pays a finished quest once, and the bonus only after all three', () => {
    const quests = weeklyQuests(WEDNESDAY);
    const allDone = Object.fromEntries(quests.map((q) => [q.id, q.goal]));
    const first = quests[0]!;
    expect(canClaimQuest({ claimId: first.id, quests, progress: allDone, claimed: [] })).toBe('ok');
    expect(
      canClaimQuest({ claimId: first.id, quests, progress: { [first.id]: 0 }, claimed: [] }),
    ).toBe('not_done');
    expect(
      canClaimQuest({ claimId: first.id, quests, progress: allDone, claimed: [first.id] }),
    ).toBe('already_claimed');
    expect(
      canClaimQuest({ claimId: QUEST_BONUS_ID, quests, progress: { [first.id]: 9 }, claimed: [] }),
    ).toBe('not_done');
    expect(canClaimQuest({ claimId: QUEST_BONUS_ID, quests, progress: allDone, claimed: [] })).toBe(
      'ok',
    );
    // A quest already paid stays done, even if its friend has left.
    expect(
      canClaimQuest({
        claimId: QUEST_BONUS_ID,
        quests,
        progress: { ...allDone, [first.id]: 0 },
        claimed: [first.id],
      }),
    ).toBe('ok');
    expect(canClaimQuest({ claimId: 'made_up', quests, progress: allDone, claimed: [] })).toBe(
      'unknown',
    );
    expect(questCoins(QUEST_BONUS_ID, quests)).toBe(QUEST_BONUS_COINS);
    expect(questCoins(first.id, quests)).toBe(first.coins);
  });
});
