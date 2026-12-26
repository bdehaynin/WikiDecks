// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NeedCoinsLink } from './need-coins-link';

const lock = vi.hoisted(() => ({ value: null as null | { label: string } }));
vi.mock('./price-provider', () => ({ usePurchaseLock: () => lock.value }));
vi.mock('./wikicoin-store-modal', () => ({
  WikicoinStoreModal: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-label="Store">
      <button onClick={onClose}>Close</button>
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  lock.value = null;
});

describe('NeedCoinsLink', () => {
  it('opens the store without passing the tap on to what it sits in', () => {
    const behind = vi.fn();
    render(
      <div onClick={behind}>
        <NeedCoinsLink />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Buy WikiCoins' }));
    expect(screen.getByRole('dialog', { name: 'Store' })).toBeTruthy();
    fireEvent.click(screen.getByText('Close'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(behind).not.toHaveBeenCalled();
  });

  it('leads to the quests while this player cannot buy', () => {
    lock.value = { label: 'Coming soon' };
    render(<NeedCoinsLink />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('link', { name: 'Earn WikiCoins' }).getAttribute('href')).toBe(
      '/achievements',
    );
  });
});
