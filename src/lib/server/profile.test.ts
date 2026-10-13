import { describe, expect, it } from 'vitest';
import { countDistinctOwnedCards } from '../profile-completion';

describe('countDistinctOwnedCards', () => {
  it('counts distinct encyclopedia entries rather than duplicate copies', () => {
    expect(countDistinctOwnedCards(['card-a', 'card-a', 'card-b', 'card-c', 'card-c'])).toBe(3);
  });

  it('returns zero for an empty collection', () => {
    expect(countDistinctOwnedCards([])).toBe(0);
  });
});
