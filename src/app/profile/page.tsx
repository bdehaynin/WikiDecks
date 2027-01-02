import type { Metadata } from 'next';
import Link from 'next/link';
import { UserRoundX } from 'lucide-react';

import { EmptyState } from '@/components/empty-state';
import { FirstSteps } from '@/components/first-steps-list';
import { ProfileView } from '@/components/profile-view';
import { MY_PROFILE_PATH } from '@/lib/api-client';
import { askWithFrameScript } from '@/lib/early-session';
import { parseProfileTab } from '@/lib/profile-tabs';

export const metadata: Metadata = {
  title: 'Profile',
  description: 'View your collection, featured cards and game statistics.',
};

/**
 * Self showcase by default; `?userId=` opens another player's public
 * showcase (`&invite=` when that player sent the link), `?deleted=1` says the player deleted their account, and `?tab=` opens the Collection or Wishlist tab. Read server-side (no Suspense needed) and handed down.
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
  const rawInvite = params['invite'];
  const invite = (Array.isArray(rawInvite) ? rawInvite[0] : rawInvite) || null;
  const initialTab = parseProfileTab(Array.isArray(rawTab) ? rawTab[0] : rawTab);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Profile</h1>
      </header>

      {params['deleted'] ? (
        <EmptyState
          icon={<UserRoundX className="h-9 w-9 text-ink-muted" aria-hidden />}
          title="This account was deleted"
          action={
            <Link href="/friends" className="btn-primary">
              Find players
            </Link>
          }
        />
      ) : (
        <>
          {/* The player's own profile is on the way while the page's code still loads. */}
          {userId ? null : (
            <script dangerouslySetInnerHTML={{ __html: askWithFrameScript(MY_PROFILE_PATH) }} />
          )}
          {/* New here through a friend's link: the way to their own first pack. */}
          {userId && invite ? <FirstSteps page="invite" /> : null}
          <ProfileView userId={userId} initialTab={initialTab} invite={invite} />
        </>
      )}
    </div>
  );
}
