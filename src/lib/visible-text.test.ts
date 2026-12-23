import { describe, expect, it } from 'vitest';

import { visibleText } from './visible-text';

describe('visibleText', () => {
  it('removes characters nobody can see', () => {
    expect(visibleText('Knowledge Seekers\u200b')).toBe('Knowledge Seekers');
    expect(visibleText('na\u200bzi')).toBe('nazi');
    expect(visibleText('\u202eevil\u202c')).toBe('evil');
    expect(visibleText('Guild\uFE0F\u200D')).toBe('Guild');
    expect(visibleText('pa\u200Cypal')).toBe('paypal');
    for (const blank of ['\u200b\u200b\u200b', '\u3164\u3164', '\u2800', '\u0000', '\ufeff'])
      expect(visibleText(blank)).toBe('');
  });

  it('keeps emoji, accents, line breaks and other scripts', () => {
    for (const text of [
      '👩‍🚀 ❤️ 1️⃣ 👩🏽‍🔬 🏳️‍🌈',
      '🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}',
      'Café Ōsaka',
      'one\n\ntwo',
      '東京 Москва',
      'می\u200Cخواهم',
      'क्\u200Dष',
    ])
      expect(visibleText(text)).toBe(text);
  });
});
