import { describe, expect, it } from 'vitest';
import { poolMaxLifetime } from '@/lib/prisma';
import { describeBatchError } from '@/lib/server/scheduled-catalogue-enrichment';

describe('poolMaxLifetime', () => {
  it('reads a whole number of seconds', () => {
    expect(poolMaxLifetime('1800')).toEqual({ maxLifetimeSeconds: 1800 });
  });

  it('leaves the pool unlimited otherwise', () => {
    for (const raw of [undefined, '', '0', '-5', '1.5', 'soon'])
      expect(poolMaxLifetime(raw)).toEqual({});
  });
});

describe('describeBatchError', () => {
  it('keeps the error code and the end of a long Prisma message', () => {
    const error = Object.assign(
      new Error(
        `Invalid \`prisma.card.upsert()\` invocation\n${'x'.repeat(3000)}\nServer has closed the connection.`,
      ),
      { name: 'PrismaClientKnownRequestError', code: 'P1017' },
    );
    const text = describeBatchError(error);
    expect(text.startsWith('PrismaClientKnownRequestError [P1017]: …')).toBe(true);
    expect(text.endsWith('Server has closed the connection.')).toBe(true);
    expect(text.length).toBeLessThan(1600);
  });

  it('prints a short message whole', () => {
    expect(describeBatchError(new Error('boom'))).toBe('Error: boom');
  });
});
