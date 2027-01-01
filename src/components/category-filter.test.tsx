// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CategoryFilter } from './category-filter';

afterEach(cleanup);

it('waits for the word to be finished before Enter picks a category', () => {
  const onChange = vi.fn();
  render(
    <CategoryFilter
      options={[
        { name: 'Cities in Japan', count: 3 },
        { name: 'Rivers', count: 2 },
      ]}
      value={null}
      onChange={onChange}
    />,
  );
  const field = screen.getByRole('combobox');
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: 'cit' } });
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(onChange).toHaveBeenCalledWith({ kind: 'exact', value: 'Cities in Japan' });
});
