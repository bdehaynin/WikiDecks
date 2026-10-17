vi.mock('server-only', () => ({}));
import { afterEach, expect, it, vi } from 'vitest';
import { GET } from './route';

afterEach(() => vi.unstubAllGlobals());

it('returns display rates and the visitor currency without shared geo caching', async () => {
  const date = new Date().toISOString().slice(0, 10);
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        new Response(
          `<Cube time='${date}'><Cube currency='USD' rate='1.2'/><Cube currency='CAD' rate='1.8'/></Cube>`,
        ),
      ),
  );
  const response = await GET(
    new Request('https://example.com/api/prices', { headers: { 'x-vercel-ip-country': 'CA' } }),
  );
  expect(await response.json()).toEqual({
    date,
    currency: 'CAD',
    rates: { EUR: 1 / 1.2, USD: 1, CAD: 1.5 },
  });
  expect(response.headers.get('cache-control')).toBe('private, no-store');
});

it('keeps USD usable when the feed fails', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  const response = await GET(new Request('https://example.com/api/prices'));
  expect(await response.json()).toEqual({ date: null, rates: { USD: 1 } });
});

it('does not publish stale cached rates', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        new Response("<Cube time='2000-01-01'><Cube currency='USD' rate='1.2'/></Cube>"),
      ),
  );
  const response = await GET(new Request('https://example.com/api/prices'));
  expect(await response.json()).toEqual({ date: null, rates: { USD: 1 } });
});
