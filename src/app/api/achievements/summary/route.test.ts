import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { countReadyAchievements } from '@/lib/server/achievements';
import { weeklyQuestBoard } from '@/lib/server/weekly-quests';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/achievements', () => ({ countReadyAchievements: vi.fn() }));
vi.mock('@/lib/server/weekly-quests', () => ({ weeklyQuestBoard: vi.fn() }));

function board(done: boolean[], claimed: boolean[], bonusClaimed = false) {
  return {
    quests: done.map((isDone, index) => ({ done: isDone, claimed: claimed[index] ?? false })),
    bonus: { ready: done.every(Boolean), claimed: bonusClaimed },
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/achievements/summary', () => {
  it('answers zero to a guest without touching the database', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect(await (await GET()).json()).toEqual({ ready: 0 });
    expect(countReadyAchievements).not.toHaveBeenCalled();
  });

  it('adds ready achievements, finished quests and the weekly bonus', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue('me');
    vi.mocked(countReadyAchievements).mockResolvedValue(2);
    vi.mocked(weeklyQuestBoard).mockResolvedValue(board([true, true, true], [true, false, false]));
    expect(await (await GET()).json()).toEqual({ ready: 5 });
  });

  it('counts nothing for quests already claimed', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue('me');
    vi.mocked(countReadyAchievements).mockResolvedValue(0);
    vi.mocked(weeklyQuestBoard).mockResolvedValue(board([true, false, true], [true, false, true]));
    expect(await (await GET()).json()).toEqual({ ready: 0 });
  });
});
