import { Suspense } from 'react';

import { BattleFromAddress, WikiBattleHub } from '@/components/wiki-battle-hub';

import { BATTLES_PATH } from '@/lib/wiki-battle-client';
import { askWithFrameScript } from '@/lib/early-session';

export const metadata = {
  title: 'Battle',
  description: 'Challenge friends and play live group quizzes with your Wikipedia cards.',
};

export default function BattlePage() {
  return (
    <>
      {/* The player's battles are on the way while the page's code still loads. */}
      <script dangerouslySetInnerHTML={{ __html: askWithFrameScript(BATTLES_PATH, ['steps']) }} />
      <Suspense fallback={<WikiBattleHub />}>
        <BattleFromAddress />
      </Suspense>
    </>
  );
}
