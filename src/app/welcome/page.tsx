import type { Metadata } from 'next';

import { LandingPage } from '@/components/landing-page';
import { inviteTitle } from '@/lib/auth-entry';

import { metadata as home } from '../page';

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
  const title = inviteTitle(typeof callbackUrl === 'string' ? callbackUrl : null);
  if (!title) return home;
  return {
    title: { absolute: title },
    description:
      'Collect, trade and battle with cards made from Wikipedia articles. Free, and you start with 10 packs.',
    robots: { index: false, follow: true },
  };
}

export default async function WelcomePage({ searchParams }: Props) {
  const address = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) {
    if (typeof value === 'string') address.set(name, value);
  }
  return <LandingPage address={address.toString()} />;
}
