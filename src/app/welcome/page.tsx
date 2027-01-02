import { cache } from 'react';
import type { Metadata } from 'next';

import { LandingPage } from '@/components/landing-page';
import { inviteTitle } from '@/lib/auth-entry';
import { APP_NAME } from '@/lib/brand';
import { cardAtAuction, inviterName } from '@/lib/server/inviter';

import { metadata as home } from '../page';

/** Asked once per visit, for the preview's title and for the form. */
const inviter = cache(inviterName);

/**
 * The home page for an address such as `/?auth=login&callbackUrl=/trades` (a rewrite in
 * `next.config.mjs`): the form it asks for is in the HTML, which a slow phone shows long before
 * the page's code runs.
 */
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * A link a player sent ends here for a visitor, and for the chat app that draws its preview: it
 * reads as the invitation it is. No canonical address then, or the preview would be the home page's.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { callbackUrl } = await searchParams;
  const invitation = typeof callbackUrl === 'string' ? callbackUrl : null;
  const invited = inviteTitle(invitation, await inviter(invitation));
  const onSale = invited ? null : await cardAtAuction(invitation);
  const title = invited ?? (onSale && `${onSale.displayTitle} is up for auction on WikiDecks`);
  if (!title) return home;
  return {
    title: { absolute: title },
    description:
      'Collect, trade and battle with cards made from Wikipedia articles. Free, and you start with 10 packs.',
    robots: { index: false, follow: true },
    // The card itself, drawn for its own page.
    ...(onSale
      ? {
          openGraph: {
            type: 'website',
            siteName: APP_NAME,
            images: [{ url: `/card/${onSale.id}/opengraph-image`, width: 1200, height: 630 }],
          },
        }
      : {}),
  };
}

export default async function WelcomePage({ searchParams }: Props) {
  const address = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) {
    if (typeof value === 'string') address.set(name, value);
  }
  return (
    <LandingPage address={address.toString()} inviter={await inviter(address.get('callbackUrl'))} />
  );
}
