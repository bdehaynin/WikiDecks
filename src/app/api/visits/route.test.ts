import { beforeEach, describe, expect, it, vi } from 'vitest';

const countVisit = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server/visits', () => ({ countVisit }));

import { POST } from './route';

const post = (body: string, headers: Record<string, string> = {}) =>
  POST(new Request('http://localhost/api/visits', { method: 'POST', body, headers }));

beforeEach(() => {
  countVisit.mockReset();
});

describe('POST /api/visits', () => {
  it('counts a visit by its source', async () => {
    const res = await post('{"kind":"visit","source":"reddit"}', { 'x-forwarded-for': '1.1.1.1' });
    expect(res.status).toBe(204);
    expect(countVisit).toHaveBeenCalledWith('visit', 'reddit');
  });

  it.each(['', 'null', '{"kind":"visit","source":"me@example.com"}', '{"kind":"x","source":"x"}'])(
    'refuses %s',
    async (body) => {
      expect((await post(body)).status).toBe(400);
      expect(countVisit).not.toHaveBeenCalled();
    },
  );

  it('leaves out robots, and a visitor counting over and over', async () => {
    const visit = '{"kind":"visit","source":"direct"}';
    await post(visit, { 'user-agent': 'Googlebot/2.1' });
    expect(countVisit).not.toHaveBeenCalled();
    for (let i = 0; i < 210; i += 1) await post(visit, { 'x-forwarded-for': '2.2.2.2' });
    expect(countVisit).toHaveBeenCalledTimes(200);
  });

  it('answers calmly when the count cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    countVisit.mockRejectedValue(new Error('down'));
    expect((await post('{"kind":"visit","source":"x"}')).status).toBe(204);
  });
});
