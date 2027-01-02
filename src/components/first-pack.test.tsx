// @vitest-environment jsdom
/**
 * components/first-pack.test.tsx
 * ---------------------------------------------------------------------------
 * The visitor's path: open the pack, see the cards, get asked for an account.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@/lib/api-client';

import { ApiError } from '@/lib/api-client';
import type { PackOpening } from '@/lib/packs';
import { FirstPack } from './first-pack';

const address = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => address.params }));

const request = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  request,
}));
vi.mock('./pack-opener-3d', () => ({ preparePackOpening: () => Promise.resolve() }));
vi.mock('./booster-reveal', () => ({
  BoosterReveal: ({ onDone }: { onDone: () => void }) => (
    <button type="button" onClick={onDone}>
      Finish reveal
    </button>
  ),
}));
vi.mock('./wiki-card', () => ({
  WikiCard: ({ card }: { card: { displayTitle: string } }) => <p>{card.displayTitle}</p>,
}));
vi.mock('./auth-form', () => ({
  AuthForm: ({ mode, guestCards }: { mode: string; guestCards?: number }) => (
    <p>{`form:${mode}:${guestCards ?? 'none'}`}</p>
  ),
}));

const OPENING = {
  seed: 'pack-1',
  cards: ['Tyrannosaurus', 'Volcano', 'Cleopatra', 'Moon', 'Jazz'].map((title) => ({
    id: title,
    displayTitle: title,
  })),
  variants: [],
} as unknown as PackOpening;

beforeEach(() => {
  address.params = new URLSearchParams();
  request.mockReset();
  vi.stubGlobal('scrollTo', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const openButton = () => screen.getByRole('button', { name: 'Open my pack' });

describe('FirstPack', () => {
  it('opens the pack first and asks for an account after the cards', async () => {
    request.mockResolvedValue({ opening: OPENING });
    render(<FirstPack initial={{ kind: 'none' }} />);
    expect(screen.queryByText(/^form:/)).toBeNull();

    fireEvent.click(openButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Finish reveal' }));
    expect(request).toHaveBeenCalledWith(
      '/api/packs/guest',
      expect.objectContaining({ method: 'POST', body: '{"source":"direct"}' }),
    );
    const heading = screen.getByRole('heading', { name: 'Keep your 5 cards' });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByRole('list', { name: 'Your cards' }).textContent).toContain('Cleopatra');
    expect(screen.getByText('form:register:5')).toBeTruthy();
  });

  it('keeps the invite for someone who signs in instead', () => {
    address.params = new URLSearchParams({ callbackUrl: '/guilds?invite=abc' });
    render(<FirstPack initial={{ kind: 'none' }} />);
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      '/?auth=login&callbackUrl=%2Fguilds%3Finvite%3Dabc#account',
    );
  });

  it('finds the cards again for a visitor who comes back', () => {
    render(<FirstPack initial={{ kind: 'waiting', opening: OPENING }} />);
    expect(screen.getByText('form:register:5')).toBeTruthy();
  });

  it('offers to sign in when the pack is already in an account', () => {
    render(<FirstPack initial={{ kind: 'claimed' }} />);
    expect(screen.getByRole('heading', { name: /already opened/i })).toBeTruthy();
    expect(screen.getByText('form:login:none')).toBeTruthy();
  });

  it('keeps the pack ready to open after an error', async () => {
    request.mockRejectedValue(new ApiError(429, 'Many packs were just opened.', null));
    render(<FirstPack initial={{ kind: 'none' }} />);
    fireEvent.click(openButton());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Many packs were just opened.');
    expect(openButton()).toBeTruthy();
  });
});
