// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { browserName, PAGE_ERRORS_SCRIPT, pageErrorLine, pagePattern } from './page-errors';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

describe('pageErrorLine', () => {
  it('says what broke, where and in which browser', () => {
    expect(
      pageErrorLine(
        {
          message: "TypeError: Cannot read properties of undefined (reading 'map')",
          stack:
            'TypeError: x\n at a (https://wiki-decks.com/_next/static/chunks/12-ab.js?dpl=dpl_1:1:345)\n at b (https://wiki-decks.com/_next/static/chunks/app/battle/%5Bid%5D/page-cd.js:2:9)',
          page: '/battle/cmyd49zsb001',
        },
        IPHONE,
      ),
    ).toBe(
      "TypeError: Cannot read properties of undefined (reading 'map') | page /battle/:id | Safari 17.4 on iPhone | at chunks/12-ab.js:1:345 < chunks/app/battle/%5Bid%5D/page-cd.js:2:9",
    );
  });

  it('keeps out what could name a person, and stays on one line', () => {
    const line = pageErrorLine(
      { message: 'Error: no\nme@example.com at /reset?token=abc', page: '/reset-password?token=a' },
      IPHONE,
    );
    expect(line).toBe('Error: no [email] at /reset | page /reset-password | Safari 17.4 on iPhone');
  });

  it('says where code that cannot be read is', () => {
    expect(
      pageErrorLine(
        {
          message: 'SyntaxError: Invalid regular expression: /(?<=a/',
          stack: 'SyntaxError: x https://wiki-decks.com/_next/static/chunks/main-app-1.js:1:9',
          page: '/',
        },
        IPHONE,
      ),
    ).toBe(
      'SyntaxError: Invalid regular expression: /(?<=a/ | page / | Safari 17.4 on iPhone | at chunks/main-app-1.js:1:9',
    );
  });

  it.each([
    [{ message: 'Script error.' }],
    [{ message: 'TypeError: Load failed' }],
    [{ message: 'TypeError: Failed to fetch' }],
    [{ message: 'ChunkLoadError: Loading chunk 12 failed.' }],
    [{ message: 'TypeError: x', stack: 'at chrome-extension://abc/content.js:1:1' }],
    [{ message: '' }],
    [{ message: 42 }],
    [null],
  ])('leaves out %j', (body) => {
    expect(pageErrorLine(body, IPHONE)).toBeNull();
  });

  it('leaves out robots', () => {
    expect(pageErrorLine({ message: 'TypeError: x' }, 'Googlebot/2.1')).toBeNull();
  });
});

it('reads the page and the browser', () => {
  expect(pagePattern('/battle/group/8J8MJR?x=1')).toBe('/battle/group/:id');
  expect(pagePattern('/collection/trade-up')).toBe('/collection/trade-up');
  expect(browserName('Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36')).toBe(
    'Chrome 131 on Android',
  );
  expect(browserName('')).toBe('unknown browser on unknown device');
});

describe('the script in the head', () => {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(null));
  const sent = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)).message);
  afterEach(() => vi.unstubAllGlobals());

  it('sends each error once, three at most, and survives odd rejections', () => {
    vi.stubGlobal('fetch', fetchMock);
    new Function(PAGE_ERRORS_SCRIPT)();
    const fail = (error: unknown) =>
      window.dispatchEvent(new ErrorEvent('error', { message: String(error), error }));
    fail(new TypeError('a'));
    fail(new TypeError('a'));
    // A picture that does not load is not a script error.
    window.dispatchEvent(new Event('error'));
    const refused = (reason: unknown) =>
      window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));
    refused(undefined);
    refused('b');
    window.__pageError?.(new Error('c'));
    window.__pageError?.(new Error('d'));
    expect(sent()).toEqual(['TypeError: a', 'b', 'Error: c']);
  });
});
