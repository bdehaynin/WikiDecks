// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModalShell } from './modal-shell';
import { SelectMenu } from './select-menu';

const OPTIONS = [
  { value: 'rarity', label: 'Rarity' },
  { value: 'name', label: 'Name' },
  { value: 'date-added', label: 'Recently added', shortLabel: 'Recent' },
];

function Harness({ onClose = () => {} }: { onClose?: () => void }) {
  const [value, setValue] = useState('rarity');
  return (
    <ModalShell title="Choose a card" onClose={onClose}>
      <SelectMenu label="Sort cards" value={value} onChange={setValue} options={OPTIONS} />
      <p>Outside</p>
    </ModalShell>
  );
}

afterEach(cleanup);

describe('SelectMenu', () => {
  it('opens a styled list and picks an option with a tap', () => {
    render(<Harness />);
    const field = screen.getByRole('combobox', { name: 'Sort cards' });
    expect(field.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(field);
    expect(field.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('option', { name: 'Rarity' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('option', { name: 'Recently added' }));
    expect(field.getAttribute('aria-expanded')).toBe('false');
    expect(within(field).getByText('Recent').className).toContain('sm:hidden');
    expect(within(field).getByText('Recently added').className).toContain('max-sm:hidden');
  });

  it('works from the keyboard with focus kept on the field', () => {
    render(<Harness />);
    const field = screen.getByRole('combobox', { name: 'Sort cards' });
    field.focus();
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field.getAttribute('aria-activedescendant')).toBe(
      screen.getByRole('option', { name: 'Rarity' }).id,
    );
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field.textContent).toBe('Name');
    fireEvent.keyDown(field, { key: 'r' });
    fireEvent.keyDown(field, { key: 'End' });
    fireEvent.keyDown(field, { key: ' ' });
    expect(within(field).getByText('Recent').className).toContain('sm:hidden');
    expect(within(field).getByText('Recently added').className).toContain('max-sm:hidden');
    expect(document.activeElement).toBe(field);
  });

  it('closes only the list on Escape, not the dialog around it', () => {
    const close = vi.fn();
    render(<Harness onClose={close} />);
    const field = screen.getByRole('combobox', { name: 'Sort cards' });
    fireEvent.click(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field.getAttribute('aria-expanded')).toBe('false');
    expect(close).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes when the player taps elsewhere', () => {
    render(<Harness />);
    const field = screen.getByRole('combobox', { name: 'Sort cards' });
    fireEvent.click(field);
    fireEvent.pointerDown(screen.getByText('Outside'));
    expect(field.getAttribute('aria-expanded')).toBe('false');
    expect(field.textContent).toBe('Rarity');
  });
});
