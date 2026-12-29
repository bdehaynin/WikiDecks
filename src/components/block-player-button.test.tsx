/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BlockPlayerButton } from './block-player-button';
import { ToastProvider } from './toast-provider';

afterEach(cleanup);

describe('BlockPlayerButton', () => {
  it('offers a report that says who it is about', () => {
    render(
      <ToastProvider>
        <BlockPlayerButton userId="u&1" username="A & B" blocked={false} onChange={vi.fn()} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Block A & B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Report this player' }));
    expect(screen.getByRole('dialog', { name: 'Report A & B' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Block A & B?' })).toBeNull();
  });
});
