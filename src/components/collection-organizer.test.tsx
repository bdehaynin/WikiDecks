// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  expect(screen.getByText('10 copies · 8 unique · 2 extra copies')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Manage tags' }));
  fireEvent.change(screen.getByLabelText('Existing tag'), { target: { value: 'History' } });
  fireEvent.change(screen.getByLabelText('Tag name'), { target: { value: 'Civilizations' } });
  fireEvent.click(screen.getByRole('button', { name: 'Rename tag' }));
  await waitFor(() =>
    expect(manageCollection).toHaveBeenCalledWith({
      scope: 'tag',
      action: 'rename',
      name: 'History',
      nextName: 'Civilizations',
      color: '#123456',
    }),
  );
  expect(changed).toHaveBeenCalledOnce();
});
it('confirms tag deletion with the affected copy count', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(<CollectionOrganizer stats={stats} onChanged={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Manage tags' }));
  fireEvent.change(screen.getByLabelText('Existing tag'), { target: { value: 'History' } });
  fireEvent.click(screen.getByRole('button', { name: 'Delete tag' }));
  expect(confirm).toHaveBeenCalledWith('Delete “History”? It will be removed from 2 card copies.');
  expect(manageCollection).not.toHaveBeenCalled();
  confirm.mockRestore();
});
