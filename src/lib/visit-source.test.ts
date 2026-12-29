import { describe, expect, it } from 'vitest';

import {
  calendarDaysBetween,
  isPaidSource,
  linkName,
  sourceFromAddress,
  sourceHint,
  sourceName,
  trackedLink,
  validSource,
  visitSource,
} from '@/lib/visit-source';

const SITE = 'https://wiki-decks.com';
const from = (path: string, referrer = '') => visitSource({ url: SITE + path, referrer });

describe('visitSource', () => {
  it.each([
    ['https://www.reddit.com/', 'reddit'],
    ['https://old.reddit.com/r/wikipedia/', 'reddit'],
    ['android-app://com.reddit.frontpage/', 'reddit'],
    ['https://t.co/abc', 'x'],
    ['https://m.youtube.com/', 'youtube'],
    ['https://www.google.co.jp/', 'google'],
    ['https://google.com/', 'google'],
    ['https://www.polygon.com/some/article?utm=1', 'site:polygon.com'],
    ['', 'direct'],
    ['not a url', 'direct'],
    ['http://192.168.0.1/', 'site:192.168.0.1'],
    ['http://localhost/', 'direct'],
  ])('reads %s as %s', (referrer, source) => expect(from('/', referrer)).toBe(source));

  it('does not take a look-alike host for the real one', () => {
    expect(from('/', 'https://notreddit.com/')).toBe('site:notreddit.com');
    expect(from('/', 'https://google.com.evil.example/')).toBe('site:google.com.evil.example');
  });

  it('puts a tagged link before the site it was found on', () => {
    expect(from('/?ref=Rarran', 'https://www.youtube.com/')).toBe('link:rarran');
    expect(from('/?ref=rarran&paid=1')).toBe('ad:rarran');
    expect(from('/?utm_source=newsletter&utm_medium=email')).toBe('link:newsletter');
    expect(from('/?utm_source=Reddit&utm_medium=cpc', 'https://www.reddit.com/')).toBe('ad:reddit');
    expect(from('/?gclid=abc', 'https://www.google.com/')).toBe('ad:google');
  });

  it('keeps the tag of a link to a page that asks to sign in first', () => {
    expect(from(`/?auth=login&callbackUrl=${encodeURIComponent('/pack?ref=rarran&paid=1')}`)).toBe(
      'ad:rarran',
    );
  });

  it('tells links sent by players apart from typed addresses', () => {
    expect(from('/card/abc123')).toBe('invite');
    expect(from(`/?callbackUrl=${encodeURIComponent('/profile?userId=u1')}`)).toBe('invite');
    expect(from('/card/abc123', 'https://www.reddit.com/')).toBe('reddit');
    expect(from('/catalog')).toBe('direct');
  });

  it('is not an arrival when coming from the site itself or back from Google sign-in', () => {
    expect(from('/catalog', `${SITE}/`)).toBeNull();
    expect(from('/pack', 'https://accounts.google.com/')).toBeNull();
  });
});

describe('the label itself', () => {
  it('only accepts labels this module makes', () => {
    for (const ok of ['reddit', 'direct', 'link:rarran', 'ad:a-1', 'site:polygon.com']) {
      expect(validSource(ok)).toBe(ok);
    }
    for (const bad of [
      'Reddit',
      'link:',
      'link:-a',
      'link:<b>',
      `link:${'a'.repeat(41)}`,
      'site:x',
      'person:ada@example.com',
      7,
      null,
    ]) {
      expect(validSource(bad)).toBeNull();
    }
  });

  it('makes a link whose label comes back the same', () => {
    expect(linkName("Rarran's Stream!")).toBe('rarrans-stream');
    expect(linkName('Élodie')).toBe('elodie');
    expect(linkName('日本')).toBe('');
    const long = linkName('a b '.repeat(20));
    expect(validSource(`link:${long}`)).toBe(`link:${long}`);
    const link = trackedLink(SITE, 'Dex Video 2', true);
    expect(link).toBe(`${SITE}/?ref=dex-video-2&paid=1`);
    expect(visitSource({ url: link, referrer: '' })).toBe('ad:dex-video-2');
  });

  it('travels in the address a Google sign-up comes back to', () => {
    expect(sourceFromAddress(`${SITE}/pack#from=link%3Ararran`)).toBe('link:rarran');
    expect(sourceFromAddress(`${SITE}/pack`)).toBeNull();
    expect(sourceFromAddress(`${SITE}/pack#from=%E0%A4%A`)).toBeNull();
    expect(sourceFromAddress(`${SITE}/pack#from=<script>`)).toBeNull();
  });

  it('reads well in the table', () => {
    expect(sourceName('reddit')).toBe('Reddit');
    expect(sourceName('youtube')).toBe('YouTube');
    expect(sourceName('site:polygon.com')).toBe('polygon.com');
    expect(sourceHint('site:polygon.com')).toBeNull();
    // The same name can be a free link and a paid one: the line below tells them apart.
    expect(sourceName('link:rarran')).toBe('rarran');
    expect(sourceHint('link:rarran')).toBe('Link you made');
    expect(sourceName('ad:rarran')).toBe('rarran');
    expect(sourceHint('ad:rarran')).toBe('Link you paid for');
    expect(sourceName('link:other')).toBe('Other links');
    expect(sourceHint('direct')).toMatch(/Typed the address/);
    expect(isPaidSource('ad:rarran')).toBe(true);
    expect(isPaidSource('link:rarran')).toBe(false);
  });
});

describe('calendarDaysBetween', () => {
  it('counts nights on the player’s own calendar', () => {
    const evening = new Date('2027-01-10T14:00:00Z'); // 23:00 in Tokyo
    const later = new Date('2027-01-10T16:00:00Z'); // 01:00 the next day there
    expect(calendarDaysBetween(evening, later, 'Asia/Tokyo')).toBe(1);
    expect(calendarDaysBetween(evening, later)).toBe(0);
    expect(calendarDaysBetween(evening, new Date('2027-01-17T10:00:00Z'), 'Asia/Tokyo')).toBe(7);
  });

  it('is not thrown off by a clock change', () => {
    expect(
      calendarDaysBetween(
        new Date('2027-03-13T12:00:00Z'),
        new Date('2027-03-20T12:00:00Z'),
        'America/Vancouver',
      ),
    ).toBe(7);
  });
});
