import type { Metadata } from 'next';

import { ProfileView } from '@/components/profile-view';

export const metadata: Metadata = {
  title: 'Profile',
  description: 'Dex level, lifetime stats, strongest cards and completion on WikiDecks.',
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
        <p className="mt-1 text-sm text-slate-400">
          {userId ? 'A fellow collector, on the record.' : 'Your journey, on the record.'}
        </p>
      </header>

      <ProfileView userId={userId} />
    </div>
  );
}
