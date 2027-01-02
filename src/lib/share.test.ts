/**
 * lib/share.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for profile sharing: URL construction (id-based, trimmed,
 * encoded) and clipboard copying with its fallback chain.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  buildCardShareUrl,
  buildProfileShareUrl,
  buildRecapShareUrl,
  copyTextToClipboard,
  isShareableCardId,
  profilePathIn,
  shareLink,
  touchShareSheet,
} from './share';

describe('buildProfileShareUrl', () => {
  it('builds the id-addressed public profile link', () => {
    expect(buildProfileShareUrl('https://wikidecks.com', 'u-1')).toBe(
      'https://wikidecks.com/profile?userId=u-1',
    );
  });

  it('trims and de-slashes the origin, encodes the id', () => {
    expect(buildProfileShareUrl('https://wikidecks.com///', 'u 1')).toBe(
      'https://wikidecks.com/profile?userId=u%201',
    );
  });

  it('carries the code of an invitation', () => {
    expect(buildProfileShareUrl('https://wikidecks.com', 'u-1', 'g1-ab12')).toBe(
      'https://wikidecks.com/profile?userId=u-1&invite=g1-ab12',
    );
  });

  it('returns null for unusable inputs', () => {
    expect(buildProfileShareUrl('', 'u-1')).toBeNull();
    expect(buildProfileShareUrl('https://wikidecks.com', '   ')).toBeNull();
  });
});

describe('profilePathIn', () => {
  it('finds the page a pasted invitation leads to', () => {
    const link = buildProfileShareUrl('https://wikidecks.com', 'u-1', 'g1-ab12')!;
    for (const text of [link, `Collect Wikipedia cards with me on WikiDecks\n${link}`])
      expect(profilePathIn(text)).toBe('/profile?userId=u-1&invite=g1-ab12');
    expect(profilePathIn('https://elsewhere.example/profile?userId=u-1&x=1')).toBe(
      '/profile?userId=u-1',
    );
  });

  it('leaves names and other links alone', () => {
    for (const text of ['Ada', '', 'https://wikidecks.com/card/c1', '/profile?userId='])
      expect(profilePathIn(text)).toBeNull();
  });
});

describe('copyTextToClipboard', () => {
  it('prefers the async clipboard API', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await expect(copyTextToClipboard('hello')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
    vi.unstubAllGlobals();
  });

  it('reports failure instead of throwing when nothing works', async () => {
    vi.stubGlobal('navigator', {});
    await expect(copyTextToClipboard('hello')).resolves.toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('card sharing', () => {
  const data = { title: 'Moon · Rare', text: 'Moon, a Rare card', url: 'https://x.test/card/abc' };

  it('builds the public recap URL', () => {
    expect(buildRecapShareUrl('https://wiki-decks.com/', 'abc-2026-0123456789abcdef')).toBe(
      'https://wiki-decks.com/recap/abc-2026-0123456789abcdef',
    );
  });

  it('builds the public card URL', () => {
    expect(buildCardShareUrl('https://wiki-decks.com/', 'clx0abc123def456ghi789jk')).toBe(
      'https://wiki-decks.com/card/clx0abc123def456ghi789jk',
    );
  });

  it('only shares minted catalogue cards', () => {
    expect(isShareableCardId('clx0abc123def456ghi789jk')).toBe(true);
    expect(isShareableCardId('source:12345')).toBe(false);
    expect(isShareableCardId('short')).toBe(false);
  });

  it('prefers the share sheet', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const copy = vi.fn();
    await expect(shareLink(data, share, copy)).resolves.toBe('shared');
    expect(share).toHaveBeenCalledWith(data);
    expect(copy).not.toHaveBeenCalled();
  });

  it('treats a dismissed share sheet as cancelled, not failed', async () => {
    const abort = Object.assign(new Error('dismissed'), { name: 'AbortError' });
    const copy = vi.fn();
    await expect(shareLink(data, vi.fn().mockRejectedValue(abort), copy)).resolves.toBe(
      'cancelled',
    );
    expect(copy).not.toHaveBeenCalled();
  });

  it('copies the link when there is no share sheet or it is refused', async () => {
    const copy = vi.fn().mockResolvedValue(true);
    await expect(shareLink(data, undefined, copy)).resolves.toBe('copied');
    const refused = Object.assign(new Error('nope'), { name: 'NotAllowedError' });
    await expect(shareLink(data, vi.fn().mockRejectedValue(refused), copy)).resolves.toBe('copied');
    expect(copy).toHaveBeenCalledWith(data.url);
  });

  it('reports a failure when the link cannot be copied either', async () => {
    await expect(shareLink(data, undefined, vi.fn().mockResolvedValue(false))).resolves.toBe(
      'failed',
    );
  });
});

describe('touchShareSheet', () => {
  function stub(share: unknown, coarse: boolean) {
    vi.stubGlobal('navigator', { share });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: coarse }) });
  }

  it('uses the share sheet on touch devices', () => {
    const share = vi.fn().mockResolvedValue(undefined);
    stub(share, true);
    const sheet = touchShareSheet();
    expect(sheet).toBeTypeOf('function');
    void sheet?.({ url: 'https://x.test' });
    expect(share).toHaveBeenCalledWith({ url: 'https://x.test' });
    vi.unstubAllGlobals();
  });

  it('copies instead on a desktop, even where a share dialog exists', () => {
    stub(vi.fn(), false);
    expect(touchShareSheet()).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('copies when the browser has no share sheet', () => {
    stub(undefined, true);
    expect(touchShareSheet()).toBeUndefined();
    vi.unstubAllGlobals();
  });
});
