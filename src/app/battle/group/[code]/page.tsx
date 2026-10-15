import { WikiBattleParty } from '@/components/wiki-battle-party';

export const metadata = { title: 'Group battle' };
export default async function PartyPage({ params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  return <WikiBattleParty key={code} code={code} />;
}
