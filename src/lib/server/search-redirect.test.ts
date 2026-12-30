import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: (work: unknown) => work }));
vi.mock('@/lib/wikipedia', () => ({ fetchMediaWikiJson: vi.fn() }));

import { fetchMediaWikiJson } from '@/lib/wikipedia';
import { redirectIn, redirectOf } from './search-redirect';

const answer = (pages: object[], redirects: object[] = []) =>
  ({ query: { redirects, pages } }) as Parameters<typeof redirectIn>[0];

it('follows the first spelling that leads to an article', () => {
  const found = answer(
    [{ title: 'Lotr', missing: true }, { title: 'The Lord of the Rings' }],
    [{ from: 'LOTR', to: 'The Lord of the Rings' }],
  );
  expect(redirectIn(found, ['lotr', 'LOTR', 'Lotr'])).toBe('The Lord of the Rings');
});

it('ignores pages of meanings and the same title written otherwise', () => {
  const meanings = { title: 'MJ (disambiguation)', pageprops: { disambiguation: '' } };
  expect(
    redirectIn(answer([meanings], [{ from: 'MJ', to: meanings.title }]), ['mj', 'MJ']),
  ).toBeNull();
  expect(
    redirectIn(answer([{ title: 'Beyoncé' }], [{ from: 'Beyonce', to: 'Beyoncé' }]), ['Beyonce']),
  ).toBeNull();
});

it('never fails a search', async () => {
  vi.mocked(fetchMediaWikiJson).mockRejectedValueOnce(new Error('429'));
  await expect(redirectOf('lotr')).resolves.toBeNull();
  await expect(redirectOf('a|b')).resolves.toBeNull();
  expect(fetchMediaWikiJson).toHaveBeenCalledTimes(1);
});
