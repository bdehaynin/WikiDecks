/**
 * lib/trades.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for direct-trade proposal parsing, acceptance validation and
 * swap planning.
 *
 * Everything here is pure: no database, no network. The properties under
 * test are that a swap moves each pinned copy to exactly the right new
 * owner, that stale or auction-locked copies block acceptance, and that
 * conflicting proposals are identified by copy - never by catalogue card.
 */

import { describe, expect, it } from 'vitest';

import {
  CARD_MOVED_NOTE,
  conflictingTradeIds,
  COUNTER_NOTE,
  EXPIRED_NOTE,
  giftDirection,
  groupCopies,
  parseTradeProposal,
  planSwapMoves,
  sentOfferNotice,
  TRADE_NOTE_MAX_LENGTH,
  tradeBalance,
  tradeOutcome,
  tradeSideTitles,
  validateAccept,
  tradeNotePresets,
  offerLine,
  tradeBrought,
} from './trades';

const SENDER = 'sender-id';
const RECEIVER = 'receiver-id';
const THIRD = 'third-id';

// ---------------------------------------------------------------------------
// Proposal parsing
// ---------------------------------------------------------------------------

describe('parseTradeProposal', () => {
  it('accepts a well-formed two-sided proposal', () => {
    expect(
      parseTradeProposal({
        receiverId: RECEIVER,
        senderCardIds: ['copy-a'],
        receiverCardIds: ['copy-b'],
        senderNote: 'Thoughts?',
      }),
    ).toEqual({
      ok: true,
      input: {
        receiverId: RECEIVER,
        senderCardIds: ['copy-a'],
        receiverCardIds: ['copy-b'],
        senderNote: 'Thoughts?',
        senderCoins: 0,
        receiverCoins: 0,
      },
    });
  });

  it('requires a receiver and at least one offered card or coin', () => {
    expect(parseTradeProposal({ senderCardIds: ['a'], receiverCardIds: ['b'] })).toEqual({
      ok: false,
      reason: 'RECEIVER_REQUIRED',
    });
    expect(
      parseTradeProposal({ receiverId: RECEIVER, senderCardIds: [], receiverCardIds: [] }),
    ).toEqual({ ok: false, reason: 'EMPTY_OFFER' });
  });

  it('allows a one-sided card gift and coin-only offers', () => {
    expect(
      parseTradeProposal({ receiverId: RECEIVER, senderCardIds: ['gift'], receiverCardIds: [] }),
    ).toMatchObject({ ok: true, input: { senderCardIds: ['gift'], receiverCardIds: [] } });
    expect(
      parseTradeProposal({
        receiverId: RECEIVER,
        senderCardIds: [],
        receiverCardIds: [],
        senderCoins: 5,
      }),
    ).toMatchObject({ ok: true, input: { senderCoins: 5 } });
  });

  it('accepts more than six cards on either side', () => {
    const many = Array.from({ length: 12 }, (_, i) => `copy-${i}`);
    const result = parseTradeProposal({
      receiverId: RECEIVER,
      senderCardIds: many,
      receiverCardIds: ['receiver-copy'],
    });
    expect(result).toMatchObject({ ok: true, input: { senderCardIds: many } });
  });

  it('rejects a copy pinned on both sides', () => {
    expect(
      parseTradeProposal({
        receiverId: RECEIVER,
        senderCardIds: ['copy-a'],
        receiverCardIds: ['copy-a'],
      }),
    ).toEqual({ ok: false, reason: 'DUPLICATE_CARD', userCardId: 'copy-a' });
  });

  it('rejects repeats within one side', () => {
    expect(
      parseTradeProposal({
        receiverId: RECEIVER,
        senderCardIds: ['copy-a', 'copy-a'],
        receiverCardIds: ['copy-b'],
      }),
    ).toEqual({ ok: false, reason: 'DUPLICATE_CARD', userCardId: 'copy-a' });
  });

  it('caps notes at a tagline and trims them', () => {
    expect(
      parseTradeProposal({
        receiverId: RECEIVER,
        senderCardIds: ['a'],
        receiverCardIds: ['b'],
        senderNote: 'x'.repeat(281),
      }),
    ).toEqual({ ok: false, reason: 'NOTE_TOO_LONG' });
  });

  it('defaults coin stakes to zero and parses whole WikiCoins', () => {
    const base = { receiverId: RECEIVER, senderCardIds: ['a'], receiverCardIds: ['b'] };
    expect(parseTradeProposal(base)).toEqual({
      ok: true,
      input: expect.objectContaining({ senderCoins: 0, receiverCoins: 0 }),
    });
    expect(parseTradeProposal({ ...base, senderCoins: 120, receiverCoins: 0 })).toEqual({
      ok: true,
      input: expect.objectContaining({ senderCoins: 120, receiverCoins: 0 }),
    });
    expect(parseTradeProposal({ ...base, senderCoins: -5 })).toEqual({
      ok: false,
      reason: 'BAD_COINS',
      side: 'SENDER',
    });
    expect(parseTradeProposal({ ...base, receiverCoins: 1.5 })).toEqual({
      ok: false,
      reason: 'BAD_COINS',
      side: 'RECEIVER',
    });
    expect(parseTradeProposal({ ...base, senderCoins: 'many' })).toEqual({
      ok: false,
      reason: 'BAD_COINS',
      side: 'SENDER',
    });
  });
});

// ---------------------------------------------------------------------------
// Acceptance validation
// ---------------------------------------------------------------------------

function liveSlots() {
  return [
    { userCardId: 'copy-a', side: 'SENDER' as const, ownerId: SENDER },
    { userCardId: 'copy-b', side: 'RECEIVER' as const, ownerId: RECEIVER },
  ];
}

describe('parseTradeProposal, odd answers', () => {
  const offer = { receiverId: RECEIVER, senderCardIds: ['a'], receiverCardIds: ['b'] };

  it('leaves out anything that is not a card', () => {
    const parsed = parseTradeProposal({
      ...offer,
      senderCardIds: ['a', '', 7, null, { id: 'c' }],
      receiverCardIds: ['b', '', false, ['d']],
    });
    expect(parsed).toMatchObject({
      ok: true,
      input: { senderCardIds: ['a'], receiverCardIds: ['b'] },
    });
  });

  it('takes a note up to the limit, and only text', () => {
    const answer = (senderNote: unknown) => {
      const parsed = parseTradeProposal({ ...offer, senderNote });
      return parsed.ok ? parsed.input.senderNote : parsed.reason;
    };
    const longest = 'x'.repeat(TRADE_NOTE_MAX_LENGTH);
    expect(answer(` ${longest} `)).toBe(longest);
    expect(answer(`${longest}x`)).toBe('NOTE_TOO_LONG');
    expect(answer(42)).toBe('NOTE_TOO_LONG');
    expect(answer('   ')).toBeNull();
  });
});

describe('tradeOutcome', () => {
  it('says how each offer ended', () => {
    const label = (status: string, note: string | null = null) => tradeOutcome(status, note).label;
    expect(label('PENDING')).toBe('Pending');
    expect(label('ACCEPTED')).toBe('Completed');
    expect(label('REJECTED')).toBe('Declined');
    expect(label('REJECTED', COUNTER_NOTE)).toBe('Countered');
    expect(label('CANCELLED')).toBe('Cancelled');
    expect(label('CANCELLED', EXPIRED_NOTE)).toBe('Expired');
    expect(tradeOutcome('CANCELLED', CARD_MOVED_NOTE)).toMatchObject({
      label: 'Cancelled',
      reason: expect.stringContaining('changed hands'),
    });
  });
});

describe('validateAccept', () => {
  const base = {
    status: 'PENDING',
    senderId: SENDER,
    receiverId: RECEIVER,
    callerId: RECEIVER,
    lockedCopyIds: new Set<string>(),
  };

  it('accepts a clean swap', () => {
    expect(validateAccept({ ...base, slots: liveSlots() })).toEqual({ ok: true });
  });

  it('only honours PENDING trades', () => {
    expect(validateAccept({ ...base, status: 'ACCEPTED', slots: liveSlots() })).toEqual({
      ok: false,
      reason: 'NOT_PENDING',
    });
  });

  it('only the receiver may accept', () => {
    for (const callerId of [SENDER, THIRD]) {
      expect(validateAccept({ ...base, callerId, slots: liveSlots() })).toEqual({
        ok: false,
        reason: 'NOT_RECEIVER',
      });
    }
  });

  it('blocks copies that changed hands', () => {
    const slots = [
      { userCardId: 'copy-a', side: 'SENDER' as const, ownerId: THIRD },
      { userCardId: 'copy-b', side: 'RECEIVER' as const, ownerId: RECEIVER },
    ];
    expect(validateAccept({ ...base, slots })).toEqual({
      ok: false,
      reason: 'STALE_OWNERSHIP',
      userCardId: 'copy-a',
    });
  });

  it('blocks copies on the auction block', () => {
    expect(
      validateAccept({
        ...base,
        slots: liveSlots(),
        lockedCopyIds: new Set(['copy-b']),
      }),
    ).toEqual({ ok: false, reason: 'LOCKED_IN_AUCTION', userCardId: 'copy-b' });
  });

  it('checks lifecycle before ownership: settled beats stale', () => {
    const slots = [{ userCardId: 'copy-a', side: 'SENDER' as const, ownerId: THIRD }];
    expect(validateAccept({ ...base, status: 'CANCELLED', slots })).toEqual({
      ok: false,
      reason: 'NOT_PENDING',
    });
  });
});

// ---------------------------------------------------------------------------
// Swap planning
// ---------------------------------------------------------------------------

describe('planSwapMoves', () => {
  it('sends each side to the other side', () => {
    expect(
      planSwapMoves({
        senderId: SENDER,
        receiverId: RECEIVER,
        slots: [
          { userCardId: 'copy-a', side: 'SENDER' },
          { userCardId: 'copy-b', side: 'SENDER' },
          { userCardId: 'copy-c', side: 'RECEIVER' },
        ],
      }),
    ).toEqual([
      { userCardId: 'copy-a', fromUserId: SENDER, toUserId: RECEIVER },
      { userCardId: 'copy-b', fromUserId: SENDER, toUserId: RECEIVER },
      { userCardId: 'copy-c', fromUserId: RECEIVER, toUserId: SENDER },
    ]);
  });

  it('plans nothing for an empty slot list', () => {
    expect(planSwapMoves({ senderId: SENDER, receiverId: RECEIVER, slots: [] })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Conflict detection
// ---------------------------------------------------------------------------

describe('conflictingTradeIds', () => {
  const swaps = [{ userCardId: 'copy-a' }, { userCardId: 'copy-b' }];

  it('flags rival proposals pinning a swapped copy', () => {
    expect(
      conflictingTradeIds(swaps, [
        { tradeId: 'rival-1', userCardIds: ['copy-a'] },
        { tradeId: 'rival-2', userCardIds: ['copy-z'] },
        { tradeId: 'rival-3', userCardIds: ['copy-b', 'copy-y'] },
      ]).sort(),
    ).toEqual(['rival-1', 'rival-3']);
  });

  it('matches by copy, never by catalogue card', () => {
    // Same article, different copy: no conflict.
    expect(
      conflictingTradeIds(swaps, [{ tradeId: 'other-copy', userCardIds: ['copy-a2'] }]),
    ).toEqual([]);
  });

  it('returns nothing when nothing overlaps', () => {
    expect(conflictingTradeIds([], [{ tradeId: 'rival-1', userCardIds: ['copy-a'] }])).toEqual([]);
  });
});

describe('sentOfferNotice', () => {
  it('says the offer was sent while it waits for an answer', () => {
    expect(sentOfferNotice('PENDING', 'Pal')).toEqual({
      message: 'Trade offer sent to Pal.',
      kind: 'success',
    });
    expect(sentOfferNotice('PENDING', 'Pal', true).message).toBe('Counter-offer sent to Pal.');
  });

  it('reports an instant answer instead of "sent"', () => {
    expect(sentOfferNotice('ACCEPTED', 'Marginalia')).toEqual({
      message: 'Marginalia accepted your offer.',
      kind: 'success',
    });
    expect(sentOfferNotice('REJECTED', 'Marginalia')).toEqual({
      message: 'Marginalia declined your offer.',
      kind: 'info',
    });
  });
});

describe('offer screen helpers', () => {
  it('calls a one-sided offer a gift, from the viewer side', () => {
    expect(giftDirection({ cards: 0, coins: 0 }, { cards: 1, coins: 0 })).toBe('to-you');
    expect(giftDirection({ cards: 0, coins: 50 }, { cards: 0, coins: 0 })).toBe('from-you');
    expect(giftDirection({ cards: 1, coins: 0 }, { cards: 0, coins: 10 })).toBeNull();
  });

  it('reads a close match as fair and a lopsided one by who gives more', () => {
    expect(tradeBalance(100, 120)).toMatchObject({ tone: 'fair', label: 'Looks fair' });
    expect(tradeBalance(300, 100)).toMatchObject({ tone: 'uneven', label: 'You give more' });
    expect(tradeBalance(50, 300)).toMatchObject({ tone: 'uneven', label: 'You get more' });
    expect(tradeBalance(100, 100).giveShare).toBe(0.5);
  });
});

describe('trade display helpers', () => {
  it('uses the past tense only for a swap that happened', () => {
    expect(tradeSideTitles('ACCEPTED')).toEqual({ give: 'You gave', receive: 'You received' });
    expect(tradeSideTitles('REJECTED')).toEqual({ give: 'You give', receive: 'You receive' });
  });

  it('counts copies of one card and keeps the order of first appearance', () => {
    const slots = ['a', 'b', 'a', 'a'].map((id, i) => ({ userCardId: `copy-${i}`, card: { id } }));
    expect(groupCopies(slots).map((g) => [g.slot.userCardId, g.count])).toEqual([
      ['copy-0', 3],
      ['copy-1', 1],
    ]);
  });

  it('never counts a shiny with the plain copies of the same card', () => {
    const copy = (userCardId: string, isShiny: boolean) => ({
      userCardId,
      card: { id: 'c', variant: { isShiny } },
    });
    const slots = [copy('plain', false), copy('shiny', true), copy('plain-2', false)];
    expect(groupCopies(slots).map((g) => [g.slot.userCardId, g.count])).toEqual([
      ['plain', 2],
      ['shiny', 1],
    ]);
  });
});

describe('tradeNotePresets', () => {
  it('greets during the holidays only', () => {
    expect(tradeNotePresets(new Date(2026, 11, 24))[0]).toBe('Merry Christmas!');
    expect(tradeNotePresets(new Date(2026, 11, 28))[0]).toBe('Happy New Year!');
    expect(tradeNotePresets(new Date(2027, 0, 2))[0]).toBe('Happy New Year!');
    expect(tradeNotePresets(new Date(2027, 0, 7))).not.toContain('Happy New Year!');
  });
});

describe('tradeBrought', () => {
  it('names what an accepted offer brought, and only that', () => {
    expect(tradeBrought(['Chiron'], 0)).toBe('You received Chiron.');
    expect(tradeBrought(['Chiron', 'Blois'], 50)).toBe(
      'You received Chiron, Blois and 50 WikiCoins.',
    );
    expect(tradeBrought(['A', 'B', 'C', 'D'], 0)).toBe('You received 4 cards.');
    expect(tradeBrought([], 50)).toBe('You received 50 WikiCoins.');
    expect(tradeBrought([], 0)).toBe('See it in your trade history.');
  });
});

describe('offerLine', () => {
  it('reads as a swap, a gift or a request', () => {
    expect(offerLine('1 card', '2 cards')).toBe('They give 1 card for 2 cards of yours.');
    expect(offerLine('1 card', 'nothing')).toBe('A gift for you: 1 card.');
    expect(offerLine('nothing', '1 card')).toBe('They ask for 1 card and give nothing back.');
  });
});
