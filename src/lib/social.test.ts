/**
 * lib/social.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for friendship and DM rules.
 *
 * Pure relationship math, thread grouping and validation. The routes enforce
 * these against the database; these tests pin the shared understanding of
 * who may message whom and what counts as unread.
 */

import { describe, expect, it } from 'vitest';

import {
  canMessage,
  DM_MAX_LENGTH,
  friendAcceptedTitle,
  friendRecordPhrases,
  groupConversations,
  namesInShort,
  parseDmContent,
  relationshipWith,
  validateFriendRequest,
} from './social';

const ALICE = 'alice-id';
const BOB = 'bob-id';
const CAROL = 'carol-id';

function row(requesterId: string, addresseeId: string, status: string) {
  return { id: `${requesterId}->${addresseeId}`, requesterId, addresseeId, status };
}

describe('relationshipWith', () => {
  it('reports strangers as none', () => {
    expect(relationshipWith(ALICE, BOB, [])).toEqual({ kind: 'none' });
  });

  it('tracks outgoing and incoming pendings', () => {
    expect(relationshipWith(ALICE, BOB, [row(ALICE, BOB, 'PENDING')])).toEqual({
      kind: 'pending_outgoing',
      friendshipId: `${ALICE}->${BOB}`,
    });
    expect(relationshipWith(ALICE, BOB, [row(BOB, ALICE, 'PENDING')])).toEqual({
      kind: 'pending_incoming',
      friendshipId: `${BOB}->${ALICE}`,
    });
  });

  it('treats acceptance in either direction as friends', () => {
    expect(relationshipWith(ALICE, BOB, [row(ALICE, BOB, 'ACCEPTED')]).kind).toBe('friends');
    expect(relationshipWith(ALICE, BOB, [row(BOB, ALICE, 'ACCEPTED')]).kind).toBe('friends');
  });

  it('prefers friends over stale pendings', () => {
    const rows = [row(ALICE, BOB, 'PENDING'), row(BOB, ALICE, 'ACCEPTED')];
    expect(relationshipWith(ALICE, BOB, rows).kind).toBe('friends');
  });

  it('surfaces rejections without confusing them with pendings', () => {
    expect(relationshipWith(ALICE, BOB, [row(ALICE, BOB, 'REJECTED')]).kind).toBe('rejected');
  });

  it('ignores rows about third parties', () => {
    expect(relationshipWith(ALICE, BOB, [row(ALICE, CAROL, 'ACCEPTED')])).toEqual({
      kind: 'none',
    });
  });
});

describe('canMessage and validateFriendRequest', () => {
  it('only mutual friends may DM', () => {
    expect(canMessage({ kind: 'friends', friendshipId: 'x' })).toBe(true);
    expect(canMessage({ kind: 'none' })).toBe(false);
    expect(canMessage({ kind: 'pending_outgoing', friendshipId: 'x' })).toBe(false);
    expect(canMessage({ kind: 'pending_incoming', friendshipId: 'x' })).toBe(false);
  });

  it('forbids self-requests, duplicates and double pendings', () => {
    expect(validateFriendRequest(ALICE, ALICE, { kind: 'none' })).toEqual({
      ok: false,
      reason: 'SELF',
    });
    expect(validateFriendRequest(ALICE, BOB, { kind: 'friends', friendshipId: 'x' })).toEqual({
      ok: false,
      reason: 'ALREADY_FRIENDS',
    });
    expect(
      validateFriendRequest(ALICE, BOB, { kind: 'pending_outgoing', friendshipId: 'x' }),
    ).toEqual({ ok: false, reason: 'ALREADY_PENDING' });
    // Reverse-pending and rejected are handled by the route (auto-accept /
    // fresh request), so they pass validation here.
    expect(validateFriendRequest(ALICE, BOB, { kind: 'none' })).toEqual({ ok: true });
    expect(
      validateFriendRequest(ALICE, BOB, { kind: 'pending_incoming', friendshipId: 'x' }),
    ).toEqual({ ok: true });
  });
});

describe('groupConversations', () => {
  const T0 = Date.UTC(2026, 9, 7, 12);

  function message(
    senderId: string,
    receiverId: string,
    minutesAfter: number,
    read: boolean,
    id: string,
  ) {
    return {
      id,
      senderId,
      receiverId,
      content: `hi ${id}`,
      createdAt: new Date(T0 + minutesAfter * 60_000),
      readAt: receiverId === ALICE && read ? new Date(T0 + minutesAfter * 60_000) : null,
    };
  }

  it('groups by partner, newest thread first, with unread counts', () => {
    const threads = groupConversations(ALICE, [
      message(ALICE, BOB, 1, false, 'a1'),
      message(BOB, ALICE, 2, false, 'b1'),
      message(BOB, ALICE, 3, true, 'b2'),
      message(ALICE, CAROL, 4, false, 'c1'),
    ]);
    expect(threads.map((thread) => thread.otherId)).toEqual([CAROL, BOB]);
    expect(threads[0]).toMatchObject({ unread: 0 });
    expect(threads[1]).toMatchObject({
      unread: 1,
      lastMessage: expect.objectContaining({ id: 'b2' }),
    });
  });

  it('counts only messages to self as unread', () => {
    const threads = groupConversations(ALICE, [message(ALICE, BOB, 1, false, 'a1')]);
    expect(threads[0]?.unread).toBe(0);
  });

  it('returns nothing for an empty inbox', () => {
    expect(groupConversations(ALICE, [])).toEqual([]);
  });
});

describe('parseDmContent', () => {
  it('trims content', () => {
    expect(parseDmContent({ content: '  hello  ' })).toEqual({ ok: true, content: 'hello' });
  });

  it('rejects empty and oversized messages', () => {
    expect(parseDmContent({})).toEqual({ ok: false, reason: 'CONTENT_REQUIRED' });
    expect(parseDmContent({ content: '  ' })).toEqual({ ok: false, reason: 'CONTENT_REQUIRED' });
    expect(parseDmContent({ content: 'x'.repeat(DM_MAX_LENGTH + 1) })).toEqual({
      ok: false,
      reason: 'CONTENT_TOO_LONG',
    });
    expect(parseDmContent({ content: 'x'.repeat(DM_MAX_LENGTH) }).ok).toBe(true);
  });
});

describe('friendRecordPhrases', () => {
  const now = new Date('2027-03-05T12:00:00Z');
  const none = { since: '2027-01-02T12:00:00Z', wins: 0, losses: 0, groupBattles: 0, trades: 0 };

  it('says only what the two friends have done', () => {
    expect(friendRecordPhrases(none, 'Ada', now)).toEqual(['Friends since Jan 2']);
    expect(friendRecordPhrases({ ...none, trades: 1 }, 'Ada', now)).toEqual([
      'Friends since Jan 2',
      '1 trade',
    ]);
  });

  it('gives both sides of the battles, even when one has won none', () => {
    expect(
      friendRecordPhrases({ ...none, losses: 2, groupBattles: 3, trades: 4 }, 'Ada', now),
    ).toEqual(['Friends since Jan 2', 'Battles: you 0, Ada 2', '3 group battles', '4 trades']);
  });
});

describe('friendAcceptedTitle', () => {
  const at = (minutes: number) => new Date(Date.UTC(2027, 0, 1, 12, minutes));

  it('tells a yes to a request from an invite link, and a newcomer from a player', () => {
    const friend = { username: 'Mira', createdAt: at(0) };
    expect(friendAcceptedTitle(friend, { createdAt: at(1), updatedAt: at(2) })).toBe(
      'Mira accepted your friend request',
    );
    expect(friendAcceptedTitle(friend, { createdAt: at(1), updatedAt: at(1) })).toBe(
      'Mira joined WikiDecks with your invite',
    );
    expect(friendAcceptedTitle(friend, { createdAt: at(50), updatedAt: at(50) })).toBe(
      'Mira accepted your invite',
    );
  });
});

it('shortens a list of names', () => {
  expect(namesInShort(['Ann'])).toBe('Ann');
  expect(namesInShort(['Ann', 'Ben'])).toBe('Ann and Ben');
  expect(namesInShort(['Ann', 'Ben', 'Cal', 'Dee'])).toBe('Ann and 3 others');
});
