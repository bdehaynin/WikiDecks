// @vitest-environment jsdom

import { act, lazy, Suspense } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession } from 'next-auth/react';

import { AuthProvider } from './auth-provider';

vi.mock('next/navigation', () => ({ usePathname: () => '/pack' }));

function Who() {
  return <span id="who">{useSession().data?.user?.username ?? 'nobody'}</span>;
}

function Page({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <Who />
      <Suspense fallback={<p>Loading</p>}>{children}</Suspense>
    </AuthProvider>
  );
}

describe('AuthProvider', () => {
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ user: { id: 'u', username: 'alice' } }))),
    );
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('keeps the page the server drew when the sign-in arrives before its code', async () => {
    const Packs = () => (
      <p>
        Open a Pack, <Who />
      </p>
    );
    let arrive = (_: { default: typeof Packs }) => {};
    const LatePacks = lazy(() => new Promise<{ default: typeof Packs }>((done) => (arrive = done)));

    const thrownAway = vi.fn();
    const box = document.createElement('div');
    document.body.append(box);
    box.innerHTML = renderToString(
      <Page>
        <Packs />
      </Page>,
    );
    await act(async () => {
      root = hydrateRoot(
        box,
        <Page>
          <LatePacks />
        </Page>,
        { onRecoverableError: thrownAway },
      );
    });
    // React holds a loading screen back for 300 ms.
    await act(async () => new Promise((done) => setTimeout(done, 600)));
    expect(fetch).toHaveBeenCalled();
    expect(box.textContent).toContain('Open a Pack');
    expect(box.textContent).not.toContain('Loading');

    await act(async () => arrive({ default: Packs }));
    expect(box.textContent).toContain('Open a Pack, alice');
    expect(thrownAway).not.toHaveBeenCalled();
  });
});
