/** Opt-in: point VISITS_TEST_DATABASE_URL at an isolated disposable branch. */
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { recordGuildActivity, recordPackOpening } from './guild-activity';
import { claimGuestPack } from './guest-pack-claim';
import { notePlayed } from './note-played';
import { countVisit, newestPlayers, visitStats } from './visits';

vi.mock('server-only', () => ({}));

const HOUR_MS = 60 * 60 * 1000;

describe.skipIf(!process.env.VISITS_TEST_DATABASE_URL)('visit numbers with real PostgreSQL', () => {
  const tag = randomUUID().slice(0, 8);
  const rarran = `link:rarran-${tag}`;
  const dex = `ad:dex-${tag}`;
  const dan = `link:dan-${tag}`;
  const userIds: string[] = [];
  const token = createHash('sha256').update(tag).digest('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  let cardId = '';

  async function signup(
    source: string | null,
    { hoursAgo = 1, ...extra }: { hoursAgo?: number } & Record<string, unknown> = {},
  ): Promise<string> {
    const name = randomUUID().slice(0, 12);
    const { id } = await prisma.user.create({
      data: {
        username: name,
        email: `${name}@example.invalid`,
        signupSource: source,
        createdAt: new Date(Date.now() - hoursAgo * HOUR_MS),
        ...extra,
      },
      select: { id: true },
    });
    userIds.push(id);
    return id;
  }

  const numbers = async (source: string) =>
    (await visitStats(30)).sources.find((row) => row.source === source);

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.VISITS_TEST_DATABASE_URL;
    const card = await prisma.card.create({
      data: { wikiTitle: tag, displayTitle: tag, snippet: 'x' },
      select: { id: true },
    });
    cardId = card.id;
  });

  afterAll(async () => {
    await prisma.guestPack.deleteMany({ where: { tokenHash } });
    await prisma.visitCount.deleteMany({ where: { source: { endsWith: tag } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.card.deleteMany({ where: { id: cardId } });
    await prisma.$disconnect();
  });

  async function battle(challengerId: string, opponentId: string, change = {}): Promise<void> {
    const { status = 'completed', ...state } = { history: [{}], ...change } as { status?: string };
    await prisma.wikiBattle.create({
      data: {
        challengerId,
        opponentId,
        status,
        state: { winnerId: challengerId, ...state },
        expiresAt: new Date(),
      },
    });
  }
  const trade = (senderId: string, receiverId: string, status: string) =>
    prisma.trade.create({ data: { senderId, receiverId, status } });
  const party = (memberIds: string[], status: string) =>
    prisma.wikiParty.create({
      data: {
        code: randomUUID().slice(0, 6),
        hostId: memberIds[0]!,
        creatorId: memberIds[0]!,
        memberIds,
        status,
        state: {},
        expiresAt: new Date(),
      },
    });

  it('counts one first pack per person, free, bought or tried before signing up', async () => {
    // Three visitors; one opened a pack without an account and then signed up.
    for (let i = 0; i < 3; i += 1) await countVisit('visit', rarran);
    await countVisit('first_pack', rarran);
    await prisma.guestPack.create({ data: { tokenHash, cardIds: [cardId], shiny: [false] } });
    const triedFirst = await signup(rarran);
    expect(await claimGuestPack(triedFirst, token)).toBe(1);
    // Later packs of the same player change nothing.
    await prisma.$transaction((tx) => recordPackOpening(tx, triedFirst));
    expect(await numbers(rarran)).toMatchObject({ visits: 3, firstPacks: 1, signups: 1 });

    const free = await signup(rarran);
    await prisma.$transaction(async (tx) => {
      await recordPackOpening(tx, free);
      await recordPackOpening(tx, free);
    });
    const buy = (userId: string) =>
      prisma.packPurchase.create({
        data: { userId, packId: 'standard', seed: randomUUID(), cost: 100 },
      });
    await buy(await signup(rarran));
    await buy(free);
    expect(await numbers(rarran)).toMatchObject({ firstPacks: 3, signups: 3 });

    // Never opened one: points from a battle are not a pack.
    const fought = await signup(rarran);
    await prisma.$transaction((tx) => recordGuildActivity(tx, fought, `test:${tag}`, 'BATTLE', 10));
    expect(await numbers(rarran)).toMatchObject({ firstPacks: 3, signups: 4, social: 0 });
  });

  it('credits a sign-up days later to the link that brought the first pack', async () => {
    const later = createHash('sha256').update(`${tag}-later`).digest('base64url');
    await prisma.guestPack.create({
      data: {
        tokenHash: createHash('sha256').update(later).digest('hex'),
        cardIds: [cardId],
        shiny: [false],
        source: dan,
      },
    });
    // The page was closed meanwhile, so the form no longer knows the link.
    expect(await claimGuestPack(await signup('direct'), later)).toBe(1);
    expect(await numbers(dan)).toMatchObject({ signups: 1 });
    await prisma.user.deleteMany({ where: { signupSource: dan } });
    await prisma.guestPack.deleteMany({ where: { source: dan } });
  });

  it('tells per link who played again, among those who opened a first pack', async () => {
    const opened = async (hoursAgo: number, extra = {}) => {
      const id = await signup(dex, { hoursAgo, ...extra });
      await prisma.$transaction((tx) => recordPackOpening(tx, id));
    };
    await opened(24 * 10, { cameBackDay1: true, cameBackDay7: true, cameBackWeek: true });
    await opened(24 * 10, { cameBackWeek: true });
    await opened(24 * 10);
    await opened(72, { cameBackDay1: true, cameBackWeek: true });
    // Too recent to tell: not in the "of" numbers.
    await opened(30, { cameBackDay1: true, cameBackWeek: true });
    // Never opened a pack: a signup, and nothing more.
    await signup(dex, { hoursAgo: 24 * 10, cameBackDay1: true, cameBackWeek: true });
    expect(await numbers(dex)).toMatchObject({
      signups: 6,
      firstPacks: 5,
      day1: 2,
      day1Of: 4,
      week: 2,
      day7: 1,
      day7Of: 3,
    });
  });

  it('notes a return when the player plays', async () => {
    const id = await signup(dan, { hoursAgo: 24 * 3 });
    const returns = () =>
      prisma.user.findUniqueOrThrow({
        where: { id },
        select: { cameBackDay1: true, cameBackDay7: true, cameBackWeek: true },
      });
    await notePlayed(id);
    expect(await returns()).toEqual({
      cameBackDay1: false,
      cameBackDay7: false,
      cameBackWeek: true,
    });
    await prisma.user.delete({ where: { id } });
  });

  it('counts players who finished a trade or a battle with a real player, once each', async () => {
    const friend = await signup(null);
    const bot = await signup(null, { isBot: true });
    const house = await signup(null, { isHouse: true });

    const sent = await signup(dan);
    await trade(sent, friend, 'ACCEPTED');
    await trade(sent, friend, 'ACCEPTED');
    await battle(sent, friend);
    await trade(friend, await signup(dan), 'ACCEPTED');
    await battle(await signup(dan), friend);
    await battle(friend, await signup(dan));
    await party([friend, await signup(dan)], 'finished');
    expect(await numbers(dan)).toMatchObject({ signups: 5, social: 5 });

    // None of these is a finished game with a person.
    await trade(await signup(dan), friend, 'PENDING');
    await trade(await signup(dan), friend, 'CANCELLED');
    await battle(await signup(dan), bot);
    await battle(await signup(dan), house);
    await battle(await signup(dan), friend, { status: 'active' });
    await battle(await signup(dan), friend, { history: [], reason: 'forfeit' });
    await party([await signup(dan), bot], 'finished');
    await party([await signup(dan)], 'finished');
    await party([await signup(dan), friend], 'cancelled');
    expect(await numbers(dan)).toMatchObject({ signups: 14, social: 5 });
  });

  it('leaves out the owner, bots and test links', async () => {
    const name = `link:left-out-${tag}`;
    const owner = await signup(name);
    await signup(name, { isBot: true });
    await signup('link:test');
    const { email } = await prisma.user.findUniqueOrThrow({ where: { id: owner } });
    const { sources } = await visitStats(30, [email]);
    expect(sources.some(({ source }) => source === name || source === 'link:test')).toBe(false);
  });

  it('lists the newest players with what each has done', async () => {
    const friend = await signup(dan, { hoursAgo: -2 });
    const busy = await signup(dan, { hoursAgo: -3, packsOpened: 4 });
    const bot = await signup(dan, { hoursAgo: -4, isBot: true });
    await trade(busy, friend, 'ACCEPTED');
    await trade(busy, friend, 'PENDING');
    await battle(friend, busy);
    await prisma.friendship.create({
      data: { requesterId: friend, addresseeId: busy, status: 'ACCEPTED' },
    });
    const list = await newestPlayers([], 2);
    expect(list.map(({ id }) => id)).toEqual([busy, friend]);
    expect(list[0]).toMatchObject({
      source: dan,
      packs: 4,
      battles: 1,
      trades: 1,
      bids: 0,
      lots: 0,
      friends: 1,
    });
    expect(list.some(({ id }) => id === bot)).toBe(false);
  });
});
