import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
// Only its `connect` is touched while the client is being built (see skip-empty-reads).
const adapter = vi.hoisted(() =>
  vi.fn(function (this: { connect: () => void }) {
    this.connect = () => {};
  }),
);
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: adapter }));
vi.mock('@/generated/prisma/client', () => ({
  PrismaClient: class {
    $disconnect = vi.fn(async () => {});
  },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
async function configuredClient(environment: string, databaseHost: string, query = '') {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('VERCEL_ENV', environment);
  vi.stubEnv('NEON_BRANCH', 'vercel-preview');
  vi.stubEnv('WIKIDECKS_EXPECTED_PREVIEW_DATABASE_HOST', 'ep-preview.example.net');
  vi.stubEnv('DATABASE_URL', `postgresql://test:fake@${databaseHost}/db${query}`);
  vi.stubEnv(
    'DATABASE_URL_UNPOOLED',
    `postgresql://test:fake@${databaseHost.replace('-pooler.', '.')}/db`,
  );
  return (await import('./prisma')).prisma;
}
async function configuredProductionSourceIndexClient(databaseHost: string) {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('NEON_BRANCH', 'production');
  vi.stubEnv('WIKIDECKS_SOURCE_INDEX_ENABLED', 'true');
  vi.stubEnv('WIKIDECKS_EXPECTED_PRODUCTION_DATABASE_HOST', 'ep-production.example.net');
  vi.stubEnv('DATABASE_URL', `postgresql://test:fake@${databaseHost}/db`);
  vi.stubEnv(
    'DATABASE_URL_UNPOOLED',
    `postgresql://test:fake@${databaseHost.replace('-pooler.', '.')}/db`,
  );
  return (await import('./prisma')).prisma;
}
describe('deployment Preview database guard', () => {
  it('rejects a different endpoint before constructing a database adapter', async () => {
    await expect(configuredClient('preview', 'ep-production.example.net')).rejects.toThrow(
      'independently verified vercel-preview host',
    );
    expect(adapter).not.toHaveBeenCalled();
  });
  it('allows the independently verified Preview pooled/direct endpoint pair', async () => {
    const client = await configuredClient('preview', 'ep-preview-pooler.example.net');
    await client.$disconnect();
    expect(adapter).toHaveBeenCalledOnce();
  });
  it('preserves existing Production client behavior', async () => {
    const client = await configuredClient('production', 'ep-production.example.net');
    await client.$disconnect();
    expect(adapter).toHaveBeenCalledOnce();
  });
  it('passes explicit full certificate verification to the actual adapter boundary', async () => {
    const client = await configuredClient(
      'production',
      'ep-production.example.net',
      '?sslmode=require',
    );
    await client.$disconnect();
    expect(adapter).toHaveBeenCalledWith({
      connectionString: 'postgresql://test:fake@ep-production.example.net/db?sslmode=verify-full',
      // A connection that never comes fails instead of hanging the request.
      connectionTimeoutMillis: 30_000,
      onConnect: expect.any(Function),
    });
  });
  it('listens for errors on every connection, so a dropped one cannot stop the server', async () => {
    const client = await configuredClient('production', 'ep-production.example.net', '');
    await client.$disconnect();
    const [{ onConnect }] = adapter.mock.calls[0] as unknown as [
      { onConnect: (connection: EventEmitter) => void },
    ];
    const connection = new EventEmitter();
    onConnect(connection);
    expect(() => connection.emit('error', new Error('terminating connection'))).not.toThrow();
  });
  it('guards the Production endpoint when the source index is enabled', async () => {
    await expect(configuredProductionSourceIndexClient('ep-wrong.example.net')).rejects.toThrow(
      'independently verified production host',
    );
    expect(adapter).not.toHaveBeenCalled();
    const client = await configuredProductionSourceIndexClient('ep-production-pooler.example.net');
    await client.$disconnect();
    expect(adapter).toHaveBeenCalledOnce();
  });
});
