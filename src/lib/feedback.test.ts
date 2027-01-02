import { expect, it } from 'vitest';

import { deviceLabel, FEEDBACK_MAX, parseFeedback } from './feedback';

it('keeps the words, the page without its query and the size of the window', () => {
  expect(
    parseFeedback({
      message: '  The coin\u200B is stuck ',
      page: '/battle/a?token=x#y',
      screen: [390, 844],
    }),
  ).toEqual({
    ok: true,
    input: { message: 'The coin is stuck', page: '/battle/a', screen: [390, 844] },
  });
  expect(parseFeedback({ message: 'x', page: 'https://a.example', screen: ['1', 2] })).toEqual({
    ok: true,
    input: { message: 'x', page: null, screen: null },
  });
});

it('refuses nothing at all and a text that is too long', () => {
  for (const body of [null, {}, { message: ' \u200B ' }, { message: 3 }]) {
    expect(parseFeedback(body).ok).toBe(false);
  }
  expect(parseFeedback({ message: 'a'.repeat(FEEDBACK_MAX + 1) }).ok).toBe(false);
});

it.each([
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    'Safari on iPhone, 390 x 844',
  ],
  [
    'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
    'Samsung Internet on Android, 390 x 844',
  ],
  [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    'Edge on Windows, 390 x 844',
  ],
  ['something else', '390 x 844'],
])('names the device in plain words', (userAgent, label) => {
  expect(deviceLabel(userAgent, [390, 844])).toBe(label);
  expect(deviceLabel(null, null)).toBeNull();
});
