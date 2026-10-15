import { expect, it } from 'vitest';
import { tagColor, tagColorKey, validTagColor } from './tag-colors';
it('shares colors across tag casing while rejecting untrusted CSS', () => {
  expect(tagColorKey(' #My   tag ')).toBe('my tag');
  expect(tagColor('My tag', { 'my tag': '#123abc' })).toBe('#123abc');
  expect(validTagColor('red;display:none')).toBe(false);
  expect(tagColor('hello', { hello: 'url(evil)' })).toMatch(/^#[0-9a-f]{6}$/);
  expect(tagColor('hello')).toBe(tagColor('HELLO'));
});
