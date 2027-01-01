import { Suspense } from 'react';

import { FirstPack } from '@/components/first-pack';

import { FirstPackFrame, FirstPackWait } from './frame';

/**
 * Shown with the tap on "Open your first pack", which did nothing until the server answered: the
 * sealed pack nearly every visitor finds here. Its button waits for the page itself.
 */
export default function Loading() {
  return (
    <FirstPackFrame>
      <div inert aria-busy className="[&_.btn-primary]:opacity-60">
        <Suspense fallback={<FirstPackWait />}>
          <FirstPack initial={{ kind: 'none' }} />
        </Suspense>
      </div>
    </FirstPackFrame>
  );
}
