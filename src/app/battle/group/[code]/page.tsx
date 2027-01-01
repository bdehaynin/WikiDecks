import type { Metadata } from 'next';

import { WikiBattleParty } from '@/components/wiki-battle-party';
import { inviteTitle } from '@/lib/auth-entry';

const invitation = inviteTitle('/battle/group/ABC234')!;
const description = 'Answer questions about Wikipedia cards with your friends. No account needed.';

/** The tab names the page; a chat app that draws the link's preview shows the invitation. */
export const metadata: Metadata = {
  title: 'Group battle',
  description,
  openGraph: { title: invitation, description, type: 'website', images: '/opengraph-image' },
  twitter: { card: 'summary_large_image', title: invitation, description },
  robots: { index: false, follow: true },
};
export default async function PartyPage({ params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  return <WikiBattleParty key={code} code={code} />;
}
