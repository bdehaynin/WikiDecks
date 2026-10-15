import type { Metadata } from 'next';

import { ProfileView } from '@/components/profile-view';

export const metadata: Metadata = {
  title: 'Profile',
  description: 'View your collection, featured cards and game statistics.',
};

/**
 * Self showcase by default; `?userId=` opens another player's public
 * showcase. Read server-side (no Suspense needed) and handed down.
 */
export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const raw = params['userId'];
  const userId = (Array.isArray(raw) ? raw[0] : raw)?.trim() || null;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Profile</h1>
      </header>

      <ProfileView userId={userId} />
    </div>
  );
}
