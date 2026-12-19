import type { Metadata } from 'next';

import { ProfileView } from '@/components/profile-view';
import { parseProfileTab } from '@/lib/profile-tabs';

export const metadata: Metadata = {
  title: 'Profile',
  description: 'View your collection, featured cards and game statistics.',
};

/**
 * Self showcase by default; `?userId=` opens another player's public
 * showcase and `?tab=` opens the Collection or Wishlist tab. Read server-side (no Suspense needed) and handed down.
 */
export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const raw = params['userId'];
  const userId = (Array.isArray(raw) ? raw[0] : raw)?.trim() || null;
  const rawTab = params['tab'];
  const initialTab = parseProfileTab(Array.isArray(rawTab) ? rawTab[0] : rawTab);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Profile</h1>
      </header>

      <ProfileView userId={userId} initialTab={initialTab} />
    </div>
  );
}
