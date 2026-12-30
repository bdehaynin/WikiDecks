import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findUniqueOrThrow: vi.fn(),
  updateMany: vi.fn(),
  cardFindFirst: vi.fn(),
  memberFindUnique: vi.fn(),
  activityFindFirst: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => {
  const client = {
    $queryRaw: () => Promise.resolve([]),
    user: {
      findUnique: mocks.findUnique,
      findUniqueOrThrow: mocks.findUniqueOrThrow,
      updateMany: mocks.updateMany,
    },
    userCard: { findFirst: mocks.cardFindFirst },
    guildMember: { findUnique: mocks.memberFindUnique },
    playerActivity: { findFirst: mocks.activityFindFirst },
  };
  return {
    prisma: {
      ...client,
      $transaction: (fn: (tx: typeof client) => unknown) => fn(client),
    },
  };
});

import { claimFirstStep, dismissFirstSteps, getFirstSteps } from './first-steps';

const now = new Date('2026-12-16T03:00:00Z');
const createdAt = new Date('2026-12-10T00:00:00Z');

function progress({ card = true, favorite = false, guild = false, battle = false } = {}) {
  mocks.cardFindFirst.mockImplementation(({ where }: { where: { isFavorite?: boolean } }) =>
    Promise.resolve(where.isFavorite ? (favorite ? { id: 'f' } : null) : card ? { id: 'c' } : null),
  );
  mocks.memberFindUnique.mockResolvedValue(guild ? { id: 'g' } : null);
  mocks.activityFindFirst.mockResolvedValue(battle ? { id: 'b' } : null);
}

beforeEach(() => {
  vi.clearAllMocks();
  progress();
  mocks.findUnique.mockResolvedValue({
    createdAt,
    firstStepsClaimed: [],
    firstStepsDismissedAt: null,
  });
  mocks.updateMany.mockResolvedValue({ count: 1 });
});

describe('first steps', () => {
  it('reads progress from the player records', async () => {
    const view = await getFirstSteps('u1', now);
    expect(view?.visible).toBe(true);
    expect(view?.doneCount).toBe(1);
    expect(view?.steps.map((step) => step.done)).toEqual([true, false, false, false]);
  });

  it('pays a finished step once, with a guard on the stored claims', async () => {
    mocks.findUniqueOrThrow.mockResolvedValue({
      createdAt,
      firstStepsClaimed: ['open_pack'],
      firstStepsDismissedAt: null,
      coins: 125,
    });
    const result = await claimFirstStep('u1', 'open_pack', now);
    expect(result).toMatchObject({ ok: true, reward: 25, coins: 125 });
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', NOT: { firstStepsClaimed: { has: 'open_pack' } } },
      data: {
        firstStepsClaimed: { push: ['open_pack'] },
        coins: { increment: 25 },
        coinReason: expect.stringMatching(/^first_steps:/),
      },
    });
  });

  it('adds the bonus to the last claim', async () => {
    progress({ favorite: true, guild: true, battle: true });
    mocks.findUnique.mockResolvedValue({
      createdAt,
      firstStepsClaimed: ['open_pack', 'favorite_card', 'join_guild'],
      firstStepsDismissedAt: null,
    });
    mocks.findUniqueOrThrow.mockResolvedValue({
      createdAt,
      firstStepsClaimed: ['open_pack', 'favorite_card', 'join_guild', 'win_battle', 'all_done'],
      firstStepsDismissedAt: null,
      coins: 300,
    });
    const result = await claimFirstStep('u1', 'win_battle', now);
    expect(result).toMatchObject({ ok: true, reward: 75 });
    if (result.ok) expect(result.view.visible).toBe(false);
  });

  it('refuses an unfinished step and a lost race', async () => {
    expect(await claimFirstStep('u1', 'join_guild', now)).toEqual({ ok: false, code: 'NOT_DONE' });
    mocks.updateMany.mockResolvedValue({ count: 0 });
    expect(await claimFirstStep('u1', 'open_pack', now)).toEqual({
      ok: false,
      code: 'ALREADY_CLAIMED',
    });
  });

  it('hides the checklist', async () => {
    await dismissFirstSteps('u1', now);
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', firstStepsDismissedAt: null },
      data: { firstStepsDismissedAt: now },
    });
  });
});
