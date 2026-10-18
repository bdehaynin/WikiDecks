// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Switch } from './switch';

afterEach(cleanup);

describe('Switch', () => {
  it('renders as an ARIA switch and reports its state', () => {
    render(<Switch label="Sound effects" checked onChange={() => {}} />);
    const toggle = screen.getByRole('switch', { name: 'Sound effects' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('calls onChange on click regardless of current state', () => {
    const onChange = vi.fn();
    render(<Switch label="Dark mode" checked={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Dark mode' }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('is disableable and stops responding to clicks', () => {
    const onChange = vi.fn();
    render(<Switch label="Blur sensitive card artwork" checked disabled onChange={onChange} />);
    const toggle = screen.getByRole('switch', { name: 'Blur sensitive card artwork' });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(toggle);
    expect(onChange).not.toHaveBeenCalled();
  });
});
