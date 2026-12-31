// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ href, prefetch, children, ...rest }: Record<string, unknown>) => (
    <a href={href as string} data-prefetch={String(prefetch)} {...rest}>
      {children as React.ReactNode}
    </a>
  ),
}));

import { EarlyLink } from './early-link';

afterEach(cleanup);

it('asks for a page only once the pointer or the keyboard reaches its link', () => {
  render(
    <>
      <EarlyLink href="/one">One</EarlyLink>
      <EarlyLink href="/two">Two</EarlyLink>
    </>,
  );
  const state = (name: string) => screen.getByText(name).dataset.prefetch;
  expect([state('One'), state('Two')]).toEqual(['false', 'false']);
  fireEvent.pointerEnter(screen.getByText('One'));
  expect([state('One'), state('Two')]).toEqual(['true', 'false']);
  fireEvent.focus(screen.getByText('Two'));
  expect(state('Two')).toBe('true');
});
