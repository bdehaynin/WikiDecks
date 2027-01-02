'use client';

/**
 * components/profile-view.tsx
 * ---------------------------------------------------------------------------
 * The player showcase: collection summary, lifetime stats, featured cards and
 * catalogue completion.
 *
 * Self view by default; `?userId=` opens another player's public showcase
 * (same shape - the builder never selects coins or email, so nothing private
 * can leak through the shared payload).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import dynamic from 'next/dynamic';
import {
  BookMarked,
  Camera,
  Loader2,
  LogIn,
  Pencil,
  Repeat,
  Swords,
  Trophy,
  UserRound,
  UsersRound,
} from 'lucide-react';

import {
  errorMessage,
  getMyProfile,
  getPublicProfile,
  privateProfileFrom,
  removeUserAvatar,
  setUserAvatar,
  setProfileVisibility,
  updateGallery,
  updateShowcase,
  ApiError,
  type PlayerProfileView,
  type PrivateProfilePlayer,
  type ProfileContact,
  type ProfileRelationship,
} from '@/lib/api-client';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { formatCount, formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { parseProfileTab, type ProfileTab } from '@/lib/profile-tabs';
import { SHOWCASE_THEMES_OPEN, showcaseThemeById } from '@/lib/showcase';
import { serverNow } from '@/lib/server-clock';
import { friendRecordPhrases, ONLINE_WINDOW_MS, type FriendRecord } from '@/lib/social';
import { tagTint } from '@/lib/tag-colors';

import { moveWithArrows } from '@/components/keyboard-groups';
import { EmptyState } from './empty-state';
import { LoadError } from './load-error';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { HouseBadge } from './house-badge';
import { SECTION_TABS, sectionTab } from './section-tabs';
import { WikicoinIcon } from './wikicoin-icon';
import { ProfileCollectionTab } from './profile-collection-tab';
import { ProfileWishlistTab } from './profile-wishlist-tab';
import { ProfileActions } from './profile-actions';
import { ProfileCustomize } from './profile-customize';
import { ProfileHero } from './profile-hero';
import { ProfilePrivateCard } from './profile-private-card';
import { ProfileTopCards } from './profile-top-cards';
import { ProfileShowcaseComponent, ProfileShowcaseEditModal } from './profile-showcase';
import { OwnedCardPicker } from './owned-card-picker';
import { ProfileAvatarCropModal, type AvatarPickerCard } from './profile-avatar-picker';

const GuildWindow = dynamic(() => import('./guild-window').then((m) => m.GuildWindow), {
  loading: () => null,
});

/** Refresh the navbar photo after a pick (the session JWT predates it). */
export function notifyAvatarChanged(): void {
  try {
    window.dispatchEvent(new Event('wikidecks:avatar-changed'));
  } catch {
    // Non-browser render: nothing is listening.
  }
}

export function ProfileView({
  userId,
  initialTab = 'showcase',
  invite = null,
}: {
  userId: string | null;
  /** Tab named in the address (`?tab=`). */
  initialTab?: ProfileTab;
  /** The code of that player's own invite link (`&invite=`). */
  invite?: string | null;
}) {
  const { data: session, status } = useSession();
  const { notify } = useToast();
  /** Nobody by this address: trying again would not help. */
  const [missing, setMissing] = useState(false);
  /** The player's own profile as last seen, while it is read again. */
  const playerId = session?.user?.id;
  const seenOwn = () => (userId ? null : lastAnswer<PlayerProfileView>('profile', playerId));
  const [profile, setProfile] = useState<PlayerProfileView | null>(seenOwn);
  const [isLoading, setIsLoading] = useState(profile === null);
  useEffect(() => {
    if (!userId && !isLoading && profile?.user.id === playerId)
      keepAnswer('profile', playerId, profile);
  }, [userId, isLoading, profile, playerId]);
  const [error, setError] = useState<string | null>(null);

  // Card-photo flow: picker (unique owned articles + search) then crop
  // (focal sliders over the circular viewport). Self view only.
  const [photoView, setPhotoView] = useState<'picker' | 'crop' | null>(null);
  const [cropCard, setCropCard] = useState<AvatarPickerCard | null>(null);
  const [focalX, setFocalX] = useState(50);
  const [focalY, setFocalY] = useState(50);
  const [isSaving, setIsSaving] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [guildOpen, setGuildOpen] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [isSavingPrivacy, setIsSavingPrivacy] = useState(false);
  const [visibilityFeedback, setVisibilityFeedback] = useState<{
    message: string;
    kind: 'success' | 'error';
  } | null>(null);

  // Showcase curation (self only); public visitors see the same frame read-only.
  const [editingShowcase, setEditingShowcase] = useState(false);
  const [isSavingShowcase, setIsSavingShowcase] = useState(false);

  // Showcase (stats and featured cards), Collection and Wishlist, for every profile.
  const [profileTab, setProfileTab] = useState<ProfileTab>(initialTab);
  const { setCoins } = usePlayer();

  const isSelf = !userId || userId === session?.user?.id;
  /** Whose cards the Collection and Wishlist tabs show. */
  const ownerId = userId ?? session?.user?.id ?? null;
  const [relationship, setRelationship] = useState<ProfileRelationship | null>(null);
  const [contact, setContact] = useState<ProfileContact | null>(null);
  const [record, setRecord] = useState<FriendRecord | null>(null);
  // A profile limited to friends: who it belongs to, for the Add friend card.
  const [locked, setLocked] = useState<{
    player: PrivateProfilePlayer;
    relationship: ProfileRelationship | null;
  } | null>(null);

  // Opening another profile starts fresh: its loading state, first tab and buttons.
  useEffect(() => {
    const seen = seenOwn();
    if (seen) setProfile(seen);
    setIsLoading(!seen);
    // Back shows the page as first fetched, while the address knows the tab it was left on.
    setProfileTab(parseProfileTab(new URLSearchParams(window.location.search).get('tab')));
    setRelationship(null);
    setContact(null);
    setRecord(null);
    setLocked(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, initialTab]);

  /** Switch tab and keep it in the address, so a link or Back returns to it. */
  function selectTab(tab: ProfileTab) {
    setProfileTab(tab);
    try {
      const url = new URL(window.location.href);
      if (tab === 'showcase') url.searchParams.delete('tab');
      else url.searchParams.set('tab', tab);
      window.history.replaceState(window.history.state, '', url);
    } catch {
      // Address left as it was: the tab still switches.
    }
  }

  useEffect(() => {
    if (!visibilityFeedback) return;
    const timeout = window.setTimeout(() => setVisibilityFeedback(null), 4000);
    return () => window.clearTimeout(timeout);
  }, [visibilityFeedback]);

  const loadId = useRef(0);
  const load = useCallback(async () => {
    // Moving on to another profile leaves the first answer without a page: it
    // would show one player's cards, and your own buttons, under another's address.
    const id = ++loadId.current;
    setError(null);
    setMissing(false);
    try {
      if (userId) {
        const result = await getPublicProfile(userId);
        if (id !== loadId.current) return;
        setProfile(result.profile);
        setRelationship(result.relationship ?? null);
        setContact(result.contact ?? null);
        setRecord(result.record ?? null);
      } else {
        const result = await getMyProfile();
        if (id !== loadId.current) return;
        setProfile(result.profile);
      }
      setLocked(null);
    } catch (cause) {
      if (id !== loadId.current) return;
      const privateProfile = privateProfileFrom(cause);
      if (privateProfile) setLocked(privateProfile);
      else {
        setMissing(cause instanceof ApiError && cause.status === 404);
        setError(errorMessage(cause, 'Could not load the profile.'));
      }
    } finally {
      if (id === loadId.current) setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (status === 'loading') return;
    if (!userId && !session?.user) {
      setIsLoading(false);
      return;
    }
    void load();
  }, [status, session?.user, userId, load]);

  function openPhotoPicker() {
    setPhotoView('picker');
  }

  /** Move to framing, seeding the sliders from the saved photo when re-framing. */
  function pickPhotoCard(card: AvatarPickerCard) {
    const current = profile?.user.avatarCard ?? null;
    setCropCard(card);
    setFocalX(current && current.cardId === card.cardId ? current.focalX : 50);
    setFocalY(current && current.cardId === card.cardId ? current.focalY : 50);
    setPhotoView('crop');
  }

  async function savePhoto() {
    if (!cropCard || isSaving) return;
    setIsSaving(true);
    try {
      await setUserAvatar(cropCard.cardId, focalX, focalY);
      notify('Profile photo saved.', 'success');
      setPhotoView(null);
      notifyAvatarChanged();
      await load();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not save your photo.'));
    } finally {
      setIsSaving(false);
    }
  }

  async function removePhoto() {
    if (isRemoving) return;
    setIsRemoving(true);
    try {
      await removeUserAvatar();
      notify('Profile photo removed.', 'success');
      setPhotoView(null);
      notifyAvatarChanged();
      await load();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not remove your photo.'));
    } finally {
      setIsRemoving(false);
    }
  }

  /** Save the background theme (a locked one is bought when affordable). */
  async function saveShowcaseTheme(themeId: string) {
    if (isSavingShowcase) return;
    setIsSavingShowcase(true);
    try {
      const result = await updateShowcase({ themeId });
      setCoins(result.coins);
      notify(
        result.purchasedTheme
          ? `Showcase saved - “${showcaseThemeById(result.purchasedTheme)?.name ?? 'Theme'}” unlocked.`
          : 'Showcase saved.',
        'success',
      );
      setEditingShowcase(false);
      await load();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not save your showcase.'));
    } finally {
      setIsSavingShowcase(false);
    }
  }

  if (status === 'loading' || isLoading) {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
        <span className="sr-only">Loading profile</span>
      </div>
    );
  }

  if (!userId && !session?.user) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <UserRound className="h-10 w-10 text-ink-muted" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to see your profile</h2>
        </div>
        <Link href="/login?callbackUrl=/profile" className="btn-primary">
          <LogIn className="h-4 w-4" aria-hidden />
          Sign in
        </Link>
      </div>
    );
  }

  if (locked) {
    return (
      <ProfilePrivateCard
        key={`${locked.player.id}:${locked.relationship}`}
        player={locked.player}
        relationship={locked.relationship}
        signedIn={Boolean(session?.user)}
        invite={invite}
        onChanged={() => void load()}
      />
    );
  }

  if (missing) {
    return (
      <EmptyState
        icon={<UserRound className="h-9 w-9 text-ink-muted" aria-hidden />}
        title={error ?? 'Player not found.'}
        action={
          <Link href="/friends" className="btn-primary">
            Find players
          </Link>
        }
      />
    );
  }

  if (error || !profile) {
    return <LoadError message={error ?? 'Could not load the profile.'} onRetry={load} />;
  }

  const tradeWith = !isSelf && relationship === 'friends' ? profile.user.username : null;

  return (
    <div className="space-y-6">
      {/* ------------------------------------------------------------ Header */}
      <div className="panel">
        <ProfileHero
          username={profile.user.username}
          avatar={profile.user.avatar}
          avatarCard={profile.user.avatarCard}
          cover={profile.cover ?? null}
          title={profile.user.profileTitle ?? null}
          badges={profile.badges ?? []}
          avatarAction={
            isSelf ? (
              <button
                type="button"
                onClick={() => void openPhotoPicker()}
                title="Change profile photo"
                aria-label="Change profile photo"
                className="tap-area absolute -bottom-1.5 -right-1.5 rounded-full bg-surface-raised p-1.5 text-ink-secondary ring-1 ring-surface-border transition-colors hover:text-ink"
              >
                <Camera className="h-3.5 w-3.5" aria-hidden />
              </button>
            ) : null
          }
          action={
            isSelf ? (
              <button
                type="button"
                className="btn-ghost tap-area relative !bg-[var(--panel-solid)] max-sm:!px-2.5"
                onClick={() => setCustomizing(true)}
              >
                <Pencil className="h-4 w-4" aria-hidden />
                <span className="max-sm:sr-only">Customize</span>
              </button>
            ) : null
          }
          aside={
            isSelf ? (
              <div className="ml-auto flex items-center gap-3 max-sm:w-full max-sm:justify-between max-sm:border-t max-sm:border-surface-border max-sm:pt-3 sm:min-w-44 sm:justify-end">
                <span className="sm:text-right">
                  <span className="block text-sm font-medium text-ink-body">
                    {profile.public === false ? 'Private profile' : 'Public profile'}
                  </span>
                  <span className="block text-xs text-ink-muted">
                    {profile.public === false ? 'Visible to friends' : 'Visible to everyone'}
                  </span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={profile.public !== false}
                  aria-label="Public profile"
                  disabled={isSavingPrivacy}
                  onClick={async () => {
                    const nextPublic = profile.public === false;
                    setIsSavingPrivacy(true);
                    try {
                      await setProfileVisibility(nextPublic);
                      setProfile((current) =>
                        current ? { ...current, public: nextPublic } : current,
                      );
                      setVisibilityFeedback({
                        message: nextPublic
                          ? 'Your profile is now public.'
                          : 'Your profile is now private.',
                        kind: 'success',
                      });
                    } catch (cause) {
                      setVisibilityFeedback({
                        message: errorMessage(cause, 'Could not change visibility.'),
                        kind: 'error',
                      });
                    } finally {
                      setIsSavingPrivacy(false);
                    }
                  }}
                  className={cn(
                    'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-wait disabled:opacity-60',
                    profile.public === false ? 'bg-slate-700' : 'bg-emerald-500',
                  )}
                >
                  <span
                    className={cn(
                      'h-6 w-6 rounded-full bg-white shadow transition-transform',
                      profile.public === false ? 'translate-x-0' : 'translate-x-6',
                    )}
                  />
                </button>
              </div>
            ) : null
          }
        >
          {profile.user.isHouse || profile.user.isBot ? (
            <div className="mt-1 space-y-1">
              <HouseBadge />
              {profile.houseNote ? (
                <p className="text-sm text-amber-800 dark:text-amber-100">{profile.houseNote}</p>
              ) : null}
            </div>
          ) : null}
          <p className="mt-1 text-sm text-ink-muted">
            {profile.joinedAt
              ? `Joined ${new Date(profile.joinedAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`
              : ''}
            {!isSelf &&
            profile.lastSeenAt &&
            serverNow() - new Date(profile.lastSeenAt).getTime() < ONLINE_WINDOW_MS
              ? `${profile.joinedAt ? ' · ' : ''}Online recently`
              : ''}
          </p>
          <p className="mt-0.5 text-sm text-ink-muted">
            {formatCount(profile.stats.cards, 'card')} ·{' '}
            {formatNumber(profile.collectionStats?.totalUnique ?? profile.completion.owned)} unique
          </p>
          {profile.guild ? (
            <p className="mt-0.5 text-sm text-ink-muted">
              Guild:{' '}
              <button
                type="button"
                onClick={() => setGuildOpen(true)}
                translate="no"
                className="tap-area relative max-w-full truncate align-bottom text-ink-accent hover:underline [.always-dark_&]:text-sky-300"
              >
                {profile.guild.name}
              </button>
            </p>
          ) : null}
        </ProfileHero>
        {profile.collectionStats?.tagOptions.some((tag) => tag.cardCount > 0) ? (
          <div className="mx-4 flex flex-wrap gap-2 border-t border-surface-border pb-4 pt-3 sm:mx-5">
            {profile.collectionStats.tagOptions
              .filter((tag) => tag.cardCount > 0)
              .slice(0, 8)
              .map((tag) => (
                <span
                  key={tag.name}
                  className="rounded-full border px-2.5 py-1 text-xs font-medium"
                  style={tagTint(tag.color)}
                >
                  {tag.name} ×{tag.cardCount}
                </span>
              ))}
          </div>
        ) : null}
        {record && relationship === 'friends' ? (
          <p className="mx-4 flex gap-2 border-t border-surface-border pb-4 pt-3 text-sm text-ink-body sm:mx-5">
            <UsersRound className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
            <span className="min-w-0 break-words">
              {friendRecordPhrases(record, profile.user.username).join(' · ')}
            </span>
          </p>
        ) : null}
        {visibilityFeedback ? (
          <div
            className={cn(
              'flex justify-center px-4 pb-4',
              visibilityFeedback.kind === 'success'
                ? 'text-emerald-700 dark:text-emerald-300'
                : 'text-red-700 dark:text-red-300',
            )}
          >
            <p
              role={visibilityFeedback.kind === 'error' ? 'alert' : 'status'}
              className={cn(
                'rounded-lg border px-4 py-2 text-sm shadow-sm',
                visibilityFeedback.kind === 'success'
                  ? 'border-emerald-400/30 bg-emerald-500/10'
                  : 'border-red-400/30 bg-red-500/10',
              )}
            >
              {visibilityFeedback.message}
            </p>
          </div>
        ) : null}
      </div>

      {!isSelf && userId && relationship && !profile.user.isHouse ? (
        <ProfileActions
          userId={userId}
          username={profile.user.username}
          isBot={profile.user.isBot === true}
          invite={invite}
          relationship={relationship}
          contact={contact}
          onBlockedChange={() => void load()}
          onRelationshipChange={(next) => {
            setRelationship(next);
            // Friends can always message and challenge each other, except a
            // player run by the game, which takes no messages.
            if (next === 'friends')
              setContact({ message: profile.user.isBot !== true, challenge: true });
          }}
        />
      ) : null}

      {/* --------------------------------------- Showcase / collection / wishlist */}
      {ownerId ? (
        <div
          className={SECTION_TABS}
          role="tablist"
          aria-label="Profile sections"
          onKeyDown={moveWithArrows}
        >
          {(
            [
              { id: 'showcase', label: 'Showcase', count: null },
              { id: 'collection', label: 'Collection', count: profile.stats.cards || null },
              { id: 'wishlist', label: 'Wishlist', count: profile.wishlistCount || null },
            ] as const
          ).map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={profileTab === entry.id}
              tabIndex={profileTab === entry.id ? 0 : -1}
              onClick={() => selectTab(entry.id)}
              className={sectionTab(profileTab === entry.id)}
            >
              {entry.label}
              {entry.count !== null ? (
                <span className="ml-1.5 font-mono text-xs tabular-nums max-[400px]:ml-0 max-[400px]:block">
                  {formatNumber(entry.count)}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}

      {profileTab === 'showcase' && (
        <>
          {/* -------------------------------------------------------------- Stats */}
          {/* Four zeros say nothing about a player who has not started yet. */}
          {profile.stats.duelsPlayed + profile.stats.auctionsWon + profile.stats.tradesCompleted >
          0 ? (
            <dl className="panel grid grid-cols-4 divide-x divide-surface-border py-2">
              <StatTile
                icon={<Swords className="h-4 w-4 text-red-400" aria-hidden />}
                label="Battles played"
                value={profile.stats.duelsPlayed}
              />
              <StatTile
                icon={<Trophy className="h-4 w-4 text-amber-400" aria-hidden />}
                label="Battles won"
                value={profile.stats.duelsWon}
              />
              <StatTile
                icon={<WikicoinIcon />}
                label="Auctions won"
                value={profile.stats.auctionsWon}
              />
              <StatTile
                icon={<Repeat className="h-4 w-4 text-emerald-400" aria-hidden />}
                label="Trades done"
                value={profile.stats.tradesCompleted}
              />
            </dl>
          ) : null}

          {/* ----------------------------------------------------------- Showcase */}
          {isSelf || profile.showcase.cards.length > 0 ? (
            <ProfileShowcaseComponent
              showcase={profile.showcase}
              isSelf={isSelf}
              onEdit={SHOWCASE_THEMES_OPEN ? () => setEditingShowcase(true) : undefined}
              onSaveGallery={async (gallery) => {
                try {
                  await updateGallery(gallery);
                } catch (cause) {
                  notify(errorMessage(cause, 'Could not save the gallery.'));
                  return false;
                }
                await load();
                return true;
              }}
            />
          ) : ownerId ? (
            <ProfileTopCards
              userId={ownerId}
              tradeWith={tradeWith}
              onSeeAll={() => selectTab('collection')}
            />
          ) : null}

          {/* --------------------------------------------------------- Completion */}
          <section className="panel space-y-2 p-4" aria-label="Collection completion">
            <h2 className="text-sm font-semibold text-ink">Collection completion</h2>
            <div
              className="h-3 overflow-hidden rounded-full bg-surface-sunken"
              role="img"
              aria-label={`${profile.completion.percent}% complete`}
            >
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-blue-500"
                style={{ width: `${profile.completion.percent}%` }}
              />
            </div>
            <p className="font-mono text-xs tabular-nums text-ink-muted">
              {formatNumber(profile.completion.owned)} / {formatNumber(profile.completion.total)}{' '}
              cards in the catalog
            </p>
          </section>
        </>
      )}

      {ownerId && profileTab === 'collection' ? (
        <div className="space-y-3">
          {isSelf ? (
            <Link href="/collection" className="btn-ghost !px-3 !py-1.5 text-sm">
              <BookMarked className="h-4 w-4" aria-hidden />
              Manage in My Collection
            </Link>
          ) : null}
          <ProfileCollectionTab userId={ownerId} tradeWith={tradeWith} />
        </div>
      ) : null}

      {ownerId && profileTab === 'wishlist' ? (
        <ProfileWishlistTab key={ownerId} userId={ownerId} isSelf={isSelf} tradeWith={tradeWith} />
      ) : null}

      {isSelf && customizing ? (
        <ProfileCustomize
          profile={profile}
          onClose={() => setCustomizing(false)}
          onSaved={() => {
            setCustomizing(false);
            void load();
          }}
        />
      ) : null}

      {/* ----------------------------------------------------- Photo modals */}
      {isSelf && photoView === 'picker' ? (
        <OwnedCardPicker
          byArticle
          clearLabel="Remove profile photo"
          onClose={() => setPhotoView(null)}
          busy={isRemoving}
          onSelect={(card) =>
            pickPhotoCard({
              cardId: card.id,
              displayTitle: card.displayTitle,
              snippet: card.snippet,
              imageUrl: card.imageUrl,
              rarity: card.rarity,
              atk: card.atk,
              def: card.def,
            })
          }
          onClear={profile.user.avatarCard?.cardId ? () => void removePhoto() : undefined}
        />
      ) : null}
      {isSelf && photoView === 'crop' && cropCard ? (
        <ProfileAvatarCropModal
          card={cropCard}
          focalX={focalX}
          focalY={focalY}
          onFocalX={setFocalX}
          onFocalY={setFocalY}
          isSaving={isSaving}
          onBack={() => setPhotoView('picker')}
          onSave={() => void savePhoto()}
          onClose={() => setPhotoView(null)}
        />
      ) : null}
      {guildOpen && profile.guild ? (
        <GuildWindow {...profile.guild} onClose={() => setGuildOpen(false)} />
      ) : null}
      {isSelf && editingShowcase ? (
        <ProfileShowcaseEditModal
          showcase={profile.showcase}
          isSaving={isSavingShowcase}
          onSave={(themeId) => void saveShowcaseTheme(themeId)}
          onClose={() => setEditingShowcase(false)}
        />
      ) : null}
    </div>
  );
}

function StatTile({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    // The number reads first; the label stays first for screen readers.
    <div className="flex min-w-0 flex-col-reverse items-center justify-end px-0.5 text-center sm:flex-row-reverse sm:justify-center sm:gap-2">
      <dt className="text-[10px] leading-tight text-ink-muted min-[360px]:text-[11px] sm:text-xs">
        {label}
      </dt>
      <dd className="flex items-center gap-1.5 font-mono text-base font-semibold tabular-nums text-ink">
        {icon}
        {formatNumber(value)}
      </dd>
    </div>
  );
}
