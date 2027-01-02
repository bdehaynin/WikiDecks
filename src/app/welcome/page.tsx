import type { Metadata } from 'next';

import { LandingPage } from '@/components/landing-page';
import { INVITATION_PREVIEW, invitationOf } from '@/lib/invitation';

import { metadata as home } from '../page';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * A link sent by a player is announced as what it is where it is posted. Without the home page's
 * canonical address, which some apps would preview instead, and out of search results.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { callbackUrl } = await searchParams;
  const invitation = typeof callbackUrl === 'string' ? invitationOf(callbackUrl) : null;
  if (!invitation) return home;
  const { title, description } = INVITATION_PREVIEW[invitation];
  return { title: { absolute: title }, description, robots: { index: false } };
}

/**
 * The home page for an address such as `/?auth=login&callbackUrl=/trades` (a rewrite in
 * `next.config.mjs`): the form it asks for is in the HTML, which a slow phone shows long before
 * the page's code runs.
 */
export default async function WelcomePage({ searchParams }: Props) {
  const address = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) {
    if (typeof value === 'string') address.set(name, value);
  }
  return <LandingPage address={address.toString()} />;
}
