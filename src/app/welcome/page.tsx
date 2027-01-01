import { LandingPage } from '@/components/landing-page';

import { metadata as home } from '../page';

/**
 * The home page for an address such as `/?auth=login&callbackUrl=/trades` (a rewrite in
 * `next.config.mjs`): the form it asks for is in the HTML, which a slow phone shows long before
 * the page's code runs.
 */
export const metadata = home;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function WelcomePage({ searchParams }: Props) {
  const address = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) {
    if (typeof value === 'string') address.set(name, value);
  }
  return <LandingPage address={address.toString()} />;
}
