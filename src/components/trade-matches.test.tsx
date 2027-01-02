// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./user-avatar', () => ({ UserAvatar: () => null }));

import { TradeMatches } from './trade-matches';

afterEach(cleanup);

const mira = {
  userId: 'mira',
  username: 'Mira',
  avatar: null,
  avatarCard: null,
  theyHave: { count: 3, title: 'Meryl Streep' },
  theyWant: { count: 1, title: 'Mary I' },
};

describe('TradeMatches', () => {
  it('says what each side could get, and opens the trade on a tap', () => {
    const onPick = vi.fn();
    render(<TradeMatches matches={[mira]} onPick={onPick} />);
    const row = screen.getByRole('button', { name: /Mira/ });
    expect(row.textContent).toContain('Has Meryl Streep and 2 more from your wishlist');
    expect(row.textContent).toContain('Wants your Mary I');
    fireEvent.click(row);
    expect(onPick).toHaveBeenCalledWith(mira);
  });

  it('takes no room without a match', () => {
    const { container } = render(<TradeMatches matches={[]} onPick={() => {}} />);
    expect(container.innerHTML).toBe('');
  });
});
