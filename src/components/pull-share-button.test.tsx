// @vitest-environment jsdom
/**
 * Share button on rare pulls: which pulls get it, the post text, the X link,
 * and the desktop menu versus the phone share sheet.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DisplayCard } from '@/lib/card-types';
import type * as ShareModule from '@/lib/share';

const mocks = vi.hoisted(() => ({ notify: vi.fn(), sheet: vi.fn(), copy: vi.fn() }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));
vi.mock('@/lib/share', async (importOriginal) => ({
  ...(await importOriginal<typeof ShareModule>()),
  touchShareSheet: () => mocks.sheet(),
  copyTextToClipboard: (text: string) => mocks.copy(text),
}));

import {
  buildXPostUrl,
  isShareworthyPull,
  PullShareButton,
  pullShareText,
} from './pull-share-button';

const card = {
  id: 'clx0abcdefghijklmnopqrst',
  displayTitle: 'Ada Lovelace',
  rarity: 'LEGENDARY',
  rarityLabel: 'Legendary',
} as DisplayCard;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('isShareworthyPull', () => {
  it('offers sharing from Ultra Rare up', () => {
    expect(isShareworthyPull('RARE')).toBe(false);
    expect(isShareworthyPull('SUPER_RARE')).toBe(false);
    expect(isShareworthyPull('ULTRA_RARE')).toBe(true);
    expect(isShareworthyPull('LEGENDARY')).toBe(true);
    expect(isShareworthyPull(undefined)).toBe(false);
  });
});

describe('share text and X link', () => {
  it('names the card and its rarity', () => {
    expect(pullShareText(card)).toBe('I just pulled Ada Lovelace, a Legendary card, on WikiDecks!');
  });

  it('encodes text and url for the X compose page', () => {
    expect(buildXPostUrl('a & b', 'https://w.com/card/1')).toBe(
      'https://x.com/intent/post?text=a%20%26%20b&url=https%3A%2F%2Fw.com%2Fcard%2F1',
    );
  });
});

describe('PullShareButton', () => {
  it('renders nothing for a card without a share page', () => {
    const { container } = render(<PullShareButton card={{ ...card, id: 'source:123' }} />);
    expect(container.innerHTML).toBe('');
  });

  it('opens the share sheet on a touch device', async () => {
    const share = vi.fn(async () => undefined);
    mocks.sheet.mockReturnValue(share);
    render(<PullShareButton card={card} />);
    fireEvent.click(screen.getByTestId('pull-share-button'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({
        text: pullShareText(card),
        url: `${window.location.origin}/card/${card.id}`,
      }),
    );
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('offers Copy link and Post on X on a desktop', async () => {
    mocks.sheet.mockReturnValue(undefined);
    mocks.copy.mockResolvedValue(true);
    render(<PullShareButton card={card} />);
    fireEvent.click(screen.getByTestId('pull-share-button'));
    const post = screen.getByRole('menuitem', { name: /post on x/i });
    expect(post.getAttribute('href')).toContain('https://x.com/intent/post?text=');
    fireEvent.click(screen.getByRole('menuitem', { name: /copy link/i }));
    await waitFor(() =>
      expect(mocks.copy).toHaveBeenCalledWith(`${window.location.origin}/card/${card.id}`),
    );
    expect(mocks.notify).toHaveBeenCalledWith(
      'Link copied. Anyone with it can see this card.',
      'success',
    );
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes the menu on Escape', () => {
    mocks.sheet.mockReturnValue(undefined);
    render(<PullShareButton card={card} />);
    fireEvent.click(screen.getByTestId('pull-share-button'));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
