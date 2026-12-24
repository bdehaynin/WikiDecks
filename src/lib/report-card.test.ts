import { expect, it } from 'vitest';
import { SELLER } from '@/lib/legal';
import { reportCardHref } from '@/lib/report-card';

it('writes an email that names the card, whatever is in its title', () => {
  const href = reportCardHref({ id: 'abc', displayTitle: 'AT&T? 100% #1' })!;
  const url = new URL(href);
  expect(url.pathname).toBe(SELLER.contactEmail);
  expect(url.searchParams.get('subject')).toBe('Report a card: AT&T? 100% #1');
  expect(url.searchParams.get('body')).toContain('https://wiki-decks.com/card/abc');
});
