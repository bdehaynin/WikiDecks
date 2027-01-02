import { describe, expect, it } from 'vitest';

import {
  buildPartyLink,
  cardLinkIn,
  chatPreview,
  groupCodeTyped,
  lotIn,
  lotMessage,
  partyInviteIn,
  textBesideCard,
} from './chat-card';
import { buildCardShareUrl } from './share';

const ID = 'cmabcdefghijklmnopqrstuvw';
const HOST = 'preview.example.app';
const LINK = `https://wiki-decks.com/card/${ID}`;

describe('cardLinkIn', () => {
  it('finds the link the Share button makes, here and on the public site', () => {
    const here = buildCardShareUrl(`https://${HOST}`, ID);
    expect(cardLinkIn(here, HOST)).toEqual({ cardId: ID, link: here });
    expect(cardLinkIn(`look ${LINK}?utm=x wow`, HOST)).toEqual({
      cardId: ID,
      link: `${LINK}?utm=x`,
    });
    expect(cardLinkIn(`https://www.wiki-decks.com/card/${ID}/`, HOST)?.cardId).toBe(ID);
  });

  it('leaves every other address alone', () => {
    for (const text of [
      `https://evil.example/card/${ID}`,
      `https://wiki-decks.com.evil.example/card/${ID}`,
      `https://evil.example/?u=wiki-decks.com/card/${ID}`,
      'https://wiki-decks.com/card/short',
      `https://wiki-decks.com/card/${ID}/edit`,
      `https://wiki-decks.com/card/${'a'.repeat(60)}`,
      'Nice pull!',
    ]) {
      expect(cardLinkIn(text, HOST), text).toBeNull();
    }
  });

  it('skips a foreign link to reach ours', () => {
    expect(cardLinkIn(`https://evil.example/card/${ID} ${LINK}`, HOST)?.link).toBe(LINK);
  });

  it('reads a long message made to slow it down at once', () => {
    const start = performance.now();
    cardLinkIn('https://a/card/'.repeat(66), HOST);
    cardLinkIn(`https://${'/card/'.repeat(160)}`, HOST);
    expect(performance.now() - start).toBeLessThan(50);
  });
});

describe('the words around a card', () => {
  it('drops the address and keeps the rest', () => {
    expect(textBesideCard(LINK, ID)).toBe('');
    expect(textBesideCard(`Look at this: ${LINK}`, ID)).toBe('Look at this:');
    expect(textBesideCard('No card', ID)).toBe('No card');
  });

  it('reads as words in the list of conversations', () => {
    expect(chatPreview(LINK, HOST)).toBe('Showed a card');
    expect(chatPreview(`My best one ${LINK}`, HOST)).toBe('My best one');
    expect(chatPreview('Hi', HOST)).toBe('Hi');
  });
});

describe('partyInviteIn', () => {
  it('finds the link to a group battle, and the words beside it', () => {
    expect(partyInviteIn(buildPartyLink(`https://${HOST}`, 'RHP2PY'), HOST)).toEqual({
      code: 'RHP2PY',
      text: '',
    });
    expect(partyInviteIn('Come! https://wiki-decks.com/battle/group/rhp2py', HOST)).toEqual({
      code: 'RHP2PY',
      text: 'Come!',
    });
    expect(chatPreview('https://wiki-decks.com/battle/group/RHP2PY', HOST)).toBe(
      'Group battle invitation',
    );
  });

  it('leaves every other address alone', () => {
    for (const text of [
      'https://evil.example/battle/group/RHP2PY',
      'https://wiki-decks.com/battle/group/RHP2PYX',
      'https://wiki-decks.com/battle/group/RHP',
      'https://wiki-decks.com/battle/cmabcdefghijklmnopqrstuvw',
      'RHP2PY',
    ]) {
      expect(partyInviteIn(text, HOST), text).toBeNull();
    }
  });
});

describe('lotIn', () => {
  const LOT = 'cn06shavc00058m7dja7rkso7';

  it('finds the lot of a message, and the words beside it', () => {
    const sent = lotMessage(`https://${HOST}`, { id: LOT, title: 'Saturn' });
    expect(lotIn(sent, HOST)).toEqual({ lotId: LOT, text: 'Saturn is up for auction' });
    expect(chatPreview(sent, HOST)).toBe('Saturn is up for auction');
    expect(chatPreview(`https://wiki-decks.com/auctions?lot=${LOT}`, HOST)).toBe(
      'Showed an auction',
    );
  });

  it('leaves every other address alone', () => {
    for (const text of [
      `https://evil.example/auctions?lot=${LOT}`,
      'https://wiki-decks.com/auctions?lot=short',
      `https://wiki-decks.com/auctions?lot=${LOT}&q=cat`,
      'https://wiki-decks.com/auctions?q=cat',
    ]) {
      expect(lotIn(text, HOST), text).toBeNull();
    }
  });
});

describe('groupCodeTyped', () => {
  it('reads a code however it was typed, and out of a pasted invitation', () => {
    for (const text of [
      'RHP2PY',
      'rhp2py',
      ' RHP 2PY ',
      'rhp2py99',
      'https://wiki-decks.com/battle/group/RHP2PY',
      'Join my group battle on WikiDecks\nhttps://wiki-decks.com/battle/group/rhp2py',
      'Group code: RHP2PY',
    ])
      expect(groupCodeTyped(text), text).toBe('RHP2PY');
    expect(groupCodeTyped('rh-p')).toBe('RHP');
  });
});
