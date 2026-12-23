// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LoadError } from './load-error';

afterEach(cleanup);

describe('LoadError', () => {
  it('announces the message and tries again, one attempt at a time', async () => {
    let finish = () => {};
    const onRetry = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(<LoadError message="Could not load trades." onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toContain('Could not load trades.');

    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Try again' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledOnce();
    expect(button.disabled).toBe(true);

    finish();
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it('loads by itself when the connection is back', () => {
    const onRetry = vi.fn();
    render(<LoadError message="Could not load trades." onRetry={onRetry} />);
    fireEvent(window, new Event('online'));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
