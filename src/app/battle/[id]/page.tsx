import { WikiBattleMatch } from '@/components/wiki-battle-match';

export const metadata = { title: 'Battle' };
export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <WikiBattleMatch key={id} id={id} />;
}
