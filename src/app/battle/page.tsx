import { Suspense } from 'react';

import { BattleFromAddress, WikiBattleHub } from '@/components/wiki-battle-hub';

export const metadata = {
  title: 'Battle',
  description: 'Challenge friends and play live group quizzes with your Wikipedia cards.',
};

export default function BattlePage() {
  return (
    <Suspense fallback={<WikiBattleHub />}>
      <BattleFromAddress />
    </Suspense>
  );
}
