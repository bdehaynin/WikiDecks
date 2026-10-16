import { describe, expect, it } from 'vitest';
import { explicitPostgresTls } from './postgres-connection';

describe('explicit PostgreSQL TLS verification', () => {
  it.each(['prefer', 'require', 'verify-ca'])(
    'makes %s verification explicit without changing the target or credentials',
    (mode) => {
      const original = new URL(
        `postgresql://user:p%40ss@db.example.net:5432/db?sslmode=${mode}&channel_binding=require&application_name=wikidecks`,
      );
      const result = new URL(explicitPostgresTls(original.toString()));
      expect(result.searchParams.get('sslmode')).toBe('verify-full');
      result.searchParams.set('sslmode', mode);
      expect(result.toString()).toBe(original.toString());
    },
  );

  it.each([
    'postgresql://wiki:wiki@localhost:5432/db',
    'postgresql://wiki:wiki@localhost:5432/db?sslmode=disable',
    'postgresql://user:password@db.example.net/db?sslmode=verify-full',
  ])('preserves already explicit and local connection settings', (url) => {
    expect(explicitPostgresTls(url)).toBe(url);
  });
});
