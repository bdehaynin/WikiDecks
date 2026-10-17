import { describe, expect, it } from 'vitest';
import { cardContentSize } from './card-grid-size';

describe('cardContentSize', () => {
  it('uses compact summaries only in small view', () => {
    expect(cardContentSize('small')).toBe('md');
  });

  it('uses article text in medium and large views', () => {
    expect(cardContentSize('medium')).toBe('lg');
    expect(cardContentSize('large')).toBe('lg');
  });
});
