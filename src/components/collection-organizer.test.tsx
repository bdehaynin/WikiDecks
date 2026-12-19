// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CollectionOrganizer } from './collection-organizer';
import { manageCollection } from '@/lib/api-client';
vi.mock('@/lib/api-client', () => ({
  manageCollection: vi.fn(async () => ({})),
  errorMessage: (_: unknown, fallback: string) => fallback,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const stats = {
  total: 10,
  totalUnique: 8,
  rarityCounts: { RARE: 10 },
  tagOptions: [{ name: 'History', color: '#123456', cardCount: 2 }],
};
it('shows distinct totals and renames an existing tag using the original name', async () => {
  const changed = vi.fn();
  render(<CollectionOrganizer stats={stats} onChanged={changed} />);
  const totals = screen.getByRole('region', { name: 'Collection statistics' }).querySelector('p');
  expect(totals?.textContent).toBe('10 copies · 8 unique · 2 extra copies');
  // Phones drop the last "copies" so the line fits beside Manage tags.
  expect(screen.getByText('copies', { exact: false, selector: 'span' }).className).toContain(
    'max-sm:hidden',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Manage tags' }));
  fireEvent.click(screen.getByRole('button', { name: /History/ }));
  fireEvent.change(screen.getByLabelText('Tag name'), { target: { value: 'Civilizations' } });
  // One Save, no separate name and color buttons.
  expect(screen.queryByRole('button', { name: 'Save name' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Save color' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Use color #a78bfa' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(manageCollection).toHaveBeenCalledWith({
      scope: 'tag',
      action: 'rename',
      name: 'History',
      nextName: 'Civilizations',
      color: '#a78bfa',
    }),
  );
  expect(changed).toHaveBeenCalledOnce();
});
it('saves a color change alone as a recolor, and only once something changed', async () => {
  render(<CollectionOrganizer stats={stats} onChanged={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Manage tags' }));
  fireEvent.click(screen.getByRole('button', { name: /History/ }));
  const save = screen.getByRole('button', { name: 'Save' });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Use color #a78bfa' }));
  fireEvent.click(save);
  await waitFor(() =>
    expect(manageCollection).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'color', name: 'History', color: '#a78bfa' }),
    ),
  );
});
it('confirms tag deletion in a WikiDecks dialog with the affected copy count', async () => {
  const confirm = vi.spyOn(window, 'confirm');
  render(<CollectionOrganizer stats={stats} onChanged={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Manage tags' }));
  fireEvent.click(screen.getByRole('button', { name: /History/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete tag' }));
  const dialog = screen.getByRole('dialog', { name: 'Delete “History”?' });
  expect(dialog.textContent).toContain('It will be removed from 2 card copies.');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(manageCollection).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Manage tags' }));
  fireEvent.click(screen.getByRole('button', { name: /History/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete tag' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete tag' }));
  await waitFor(() =>
    expect(manageCollection).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'tag', action: 'delete', name: 'History' }),
    ),
  );
  expect(confirm).not.toHaveBeenCalled();
});

it('lists rarity counts from Common to Legendary', () => {
  render(
    <CollectionOrganizer
      stats={{ ...stats, rarityCounts: { LEGENDARY: 1, COMMON: 5, RARE: 2 } }}
      onChanged={vi.fn()}
    />,
  );
  const text = screen.getByLabelText('Collection statistics').textContent ?? '';
  expect(text.indexOf('Common')).toBeLessThan(text.indexOf('Rare'));
  expect(text.indexOf('Rare')).toBeLessThan(text.indexOf('Legendary'));
});
