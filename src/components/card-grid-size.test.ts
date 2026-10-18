import { describe, expect, it } from 'vitest';
import { cardContentSize } from './card-grid-size';

describe('cardContentSize', () => {
  it('keeps small and medium views concise', () => {
    expect(cardContentSize('small')).toBe('md');
    expect(cardContentSize('medium')).toBe('md');
  });

  it('uses article text only in large view', () => {
    expect(cardContentSize('large')).toBe('lg');
  });
});
