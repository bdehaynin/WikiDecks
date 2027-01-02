import { describe, expect, it } from 'vitest';

import {
  articleIn,
  buildPartyLink,
  cardLinkIn,
  chatPreview,
  groupCodeTyped,
  lotIn,
  lotMessage,
  partyInviteIn,
  siteLinksIn,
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

  it('finds the address of the catalog while a card is open', () => {
    for (const link of [
      `https://wiki-decks.com/catalog?card=${ID}`,
      `https://wiki-decks.com/catalog?q=Solar+eclipse&card=${ID}`,
      `https://${HOST}/catalog?q=a&card=${ID}&sort=views`,
    ]) {
      expect(cardLinkIn(`see ${link}`, HOST), link).toEqual({ cardId: ID, link });
      expect(textBesideCard(`see ${link}`, ID)).toBe('see');
    }
    expect(cardLinkIn('https://wiki-decks.com/catalog?q=card', HOST)).toBeNull();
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
    cardLinkIn(`https://a/catalog?${'a&'.repeat(480)}card=`, HOST);
    siteLinksIn(`https://${'a.'.repeat(480)} ${'http://a/'.repeat(100)}`, HOST);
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
    expect(chatPreview('https://en.wikipedia.org/wiki/Blue_whale', HOST)).toBe('Blue whale');
    expect(chatPreview('Big! https://en.wikipedia.org/wiki/Blue_whale', HOST)).toBe('Big!');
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
    for (const link of ['', '&shared=1'])
      expect(chatPreview(`https://wiki-decks.com/auctions?lot=${LOT}${link}`, HOST)).toBe(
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

describe('siteLinksIn', () => {
  const HOME = 'https://wiki-decks.com';

  it('makes links of this site tappable and keeps the words around them', () => {
    expect(siteLinksIn(`Join us: ${HOME}/guilds?invite=ABC123. Now!`, HOST)).toEqual([
      { text: 'Join us: ' },
      { text: 'wiki-decks.com/guilds?invite=ABC123', path: '/guilds?invite=ABC123' },
      { text: '. Now!' },
    ]);
    expect(siteLinksIn(`(${HOME})`, HOST)[1]).toEqual({ text: 'wiki-decks.com', path: '/' });
    expect(siteLinksIn(`https://${HOST}/recap/abc`, HOST)).toEqual([
      { text: `${HOST}/recap/abc`, path: '/recap/abc' },
    ]);
  });

  it('leaves foreign and technical addresses as text', () => {
    for (const text of [
      'https://evil.example/guilds',
      'https://wiki-decks.com.evil.example/x',
      'https://wiki-decks.com@evil.example/x',
      `${HOME}//evil.example`,
      `${HOME}/\\evil.example`,
      `${HOME}/api/auth/signout`,
      'javascript:alert(1)',
      'hello',
    ]) {
      expect(siteLinksIn(text, HOST), text).toEqual([{ text }]);
    }
  });
});

describe('articleIn', () => {
  const titles = (content: string) => articleIn(content)?.titles;

  it('reads the title from an English Wikipedia address', () => {
    expect(titles('see https://en.wikipedia.org/wiki/Moon_(film)#Cast wow')).toEqual([
      'Moon (film)',
    ]);
    expect(titles('https://en.m.wikipedia.org/wiki/Beyonc%C3%A9')).toEqual(['Beyoncé']);
    expect(titles('https://en.wikipedia.org/w/index.php?title=moon&action=history')).toEqual([
      'Moon',
    ]);
    expect(titles('Read https://en.wikipedia.org/wiki/Pixar_Inc.')).toEqual([
      'Pixar Inc.',
      'Pixar Inc',
    ]);
  });

  it('leaves other languages and sites alone', () => {
    for (const text of [
      'https://fr.wikipedia.org/wiki/Chat',
      'https://en.wikipedia.org.evil.example/wiki/Cat',
      'https://en.wikipedia.org/',
      'Moon',
    ]) {
      expect(articleIn(text), text).toBeNull();
    }
  });

  it('is left out of the words beside its card', () => {
    expect(textBesideCard('Wow https://en.wikipedia.org/wiki/Moon', ID)).toBe('Wow');
  });
});
