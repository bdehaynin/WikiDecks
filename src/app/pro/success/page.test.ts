import { describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ redirect: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
import ProSuccess from './page';
describe('legacy Checkout return URL', () => {
  it('preserves the Checkout identifier on the existing billing page', async () => {
    await ProSuccess({ searchParams: Promise.resolve({ session_id: 'cs_test_fixture' }) });
    expect(mocks.redirect).toHaveBeenLastCalledWith('/pro?session_id=cs_test_fixture');
  });
  it('always redirects locally and handles missing or ambiguous identifiers', async () => {
    await ProSuccess({ searchParams: Promise.resolve({ session_id: ['one', 'two'] }) });
    expect(mocks.redirect).toHaveBeenLastCalledWith('/pro');
    await ProSuccess({
      searchParams: Promise.resolve({ session_id: 'https://attacker.example/?' }),
    });
    expect(mocks.redirect).toHaveBeenLastCalledWith(
      '/pro?session_id=https%3A%2F%2Fattacker.example%2F%3F',
    );
  });
});
