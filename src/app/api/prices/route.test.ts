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
    purchasesBlocked: false,
    rates: { EUR: 1 / 1.2, USD: 1, CAD: 1.5 },
  });
  expect(response.headers.get('cache-control')).toBe('private, max-age=3600');
});

it('keeps USD usable when the feed fails', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  const response = await GET(new Request('https://example.com/api/prices'));
  expect(await response.json()).toEqual({ date: null, rates: { USD: 1 }, purchasesBlocked: false });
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
  expect(await response.json()).toEqual({ date: null, rates: { USD: 1 }, purchasesBlocked: false });
});

it('flags visitors in Japan as unable to buy and never offers JPY', async () => {
  const date = new Date().toISOString().slice(0, 10);
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        new Response(
          `<Cube time='${date}'><Cube currency='USD' rate='1.2'/><Cube currency='JPY' rate='180'/></Cube>`,
        ),
      ),
  );
  const response = await GET(
    new Request('https://example.com/api/prices', { headers: { 'x-vercel-ip-country': 'JP' } }),
  );
  const body = await response.json();
  expect(body.purchasesBlocked).toBe(true);
  expect(body.currency).toBeUndefined();
  expect(body.rates).not.toHaveProperty('JPY');
});
