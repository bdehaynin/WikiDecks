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
    const link = screen.getByRole('link', { name: 'Report this player' });
    const href = new URL(link.getAttribute('href')!);
    expect(href.protocol).toBe('mailto:');
    expect(href.searchParams.get('subject')).toBe('Report a player: A & B');
    expect(href.searchParams.get('body')).toContain('/profile?userId=u%261');
  });
});
