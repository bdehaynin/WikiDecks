import { describe, expect, it } from 'vitest';

import { readBody } from './read-body';

const post = (body: string) => new Request('http://localhost/', { method: 'POST', body });

describe('readBody', () => {
  it('returns the fields of a normal body', async () => {
    const body = { name: 'Café 🚀', ids: ['a'], nested: { n: 1 } };
    await expect(readBody(post(JSON.stringify(body)))).resolves.toEqual(body);
  });

  it.each(['null', '3', '"text"', 'true', '{', ''])('refuses %s', async (body) => {
    await expect(readBody(post(body))).rejects.toThrow();
  });

  it.each(['{"a":"x\\u0000"}', '{"a":["\\ud800x"]}', '{"a":{"b":"\\udc00"}}'])(
    'refuses text the database cannot store: %s',
    async (body) => {
      await expect(readBody(post(body))).rejects.toThrow();
    },
  );
});
