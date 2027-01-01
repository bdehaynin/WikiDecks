import type { Metadata } from 'next';

import { LandingPage } from '@/components/landing-page';
import { APP_NAME, APP_SHORT_TAGLINE } from '@/lib/brand';

/**
 * The same for every visitor, so it is kept ready and close to them: most arrive here first, and
 * must not wait for a server to start. The cards change order every hour.
 * An address that says something about the sign-in form is drawn by `app/welcome` instead.
 */
export const revalidate = 3600;

export const metadata: Metadata = {
  title: { absolute: `${APP_NAME}: collect Wikipedia as trading cards` },
  description: APP_SHORT_TAGLINE,
  // One address for search engines, whatever sign-in parameters a link carries.
  alternates: { canonical: '/' },
};

export default function HomePage() {
  return <LandingPage />;
}
