import { WikiBattleHub } from '@/components/wiki-battle-hub';

export const metadata = {
  title: 'Battle',
  description: 'Challenge friends and play live group quizzes with your Wikipedia cards.',
};
export default async function BattlePage({
  searchParams,
}: {
  searchParams: Promise<{ friend?: string }>;
}) {
  return <WikiBattleHub friend={(await searchParams).friend ?? ''} />;
}
