import type { ReactNode } from 'react';

import { LandingBrand, LandingLegalLinks } from '@/components/landing-showcase';
import { NOT_AFFILIATED } from '@/lib/legal';

/** Around the visitor's pack, and around the wait for it. */
export function FirstPackFrame({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col gap-8 overflow-x-clip px-5 pb-6 pt-7 sm:px-8 sm:pt-9">
      <div className="mx-auto w-full max-w-6xl">
        <LandingBrand />
      </div>
      <div className="flex w-full flex-1 flex-col justify-center">{children}</div>
      <footer>
        <p className="mb-2 text-center text-xs text-ink-secondary">{NOT_AFFILIATED}</p>
        <LandingLegalLinks className="justify-center" />
      </footer>
    </main>
  );
}

export function FirstPackWait() {
  return <div className="panel mx-auto min-h-[24rem] w-full max-w-md animate-pulse" />;
}
