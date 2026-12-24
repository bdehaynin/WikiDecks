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

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  BookMarked,
  Camera,
  Loader2,
  LogIn,
  Repeat,
  Swords,
  Trophy,
  UserRound,
} from 'lucide-react';

import {
  errorMessage,
  getMyProfile,
  getPublicProfile,
  privateProfileFrom,
  removeUserAvatar,
  setUserAvatar,
  renameGallery,
  setProfileVisibility,
  updateShowcase,
  ApiError,
  type PlayerProfileView,
  type PrivateProfilePlayer,
  type ProfileContact,
  type ProfileRelationship,
} from '@/lib/api-client';
import { formatCount, formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { parseProfileTab, type ProfileTab } from '@/lib/profile-tabs';
import { SHOWCASE_THEMES_OPEN, showcaseThemeById } from '@/lib/showcase';

import { moveWithArrows } from '@/components/keyboard-groups';
import { EmptyState } from './empty-state';
import { LoadError } from './load-error';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { UserAvatar } from './user-avatar';
import { HouseBadge } from './house-badge';
import { WikicoinIcon } from './wikicoin-icon';
import { ProfileCollectionTab } from './profile-collection-tab';
import { ProfileWishlistTab } from './profile-wishlist-tab';
import { ProfileActions } from './profile-actions';
import { ProfilePrivateCard } from './profile-private-card';
import { ProfileShowcaseComponent, ProfileShowcaseEditModal } from './profile-showcase';
import { OwnedCardPicker } from './owned-card-picker';
import { ProfileAvatarCropModal, type AvatarPickerCard } from './profile-avatar-picker';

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
}: {
  userId: string | null;
  /** Tab named in the address (`?tab=`). */
  initialTab?: ProfileTab;
}) {
  const { data: session, status } = useSession();
  const { notify } = useToast();
  /** Nobody by this address: trying again would not help. */
  const [missing, setMissing] = useState(false);
  const [profile, setProfile] = useState<PlayerProfileView | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Card-photo flow: picker (unique owned articles + search) then crop
  // (focal sliders over the circular viewport). Self view only.
  const [photoView, setPhotoView] = useState<'picker' | 'crop' | null>(null);
  const [cropCard, setCropCard] = useState<AvatarPickerCard | null>(null);
  const [focalX, setFocalX] = useState(50);
  const [focalY, setFocalY] = useState(50);
  const [isSaving, setIsSaving] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [isSavingPrivacy, setIsSavingPrivacy] = useState(false);
  const [visibilityFeedback, setVisibilityFeedback] = useState<{
    message: string;
    kind: 'success' | 'error';
  } | null>(null);

  // Showcase curation (self only); public visitors see the same frame read-only.
  const [showcaseSlot, setShowcaseSlot] = useState<number | null>(null);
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
  // A profile limited to friends: who it belongs to, for the Add friend card.
  const [locked, setLocked] = useState<{
    player: PrivateProfilePlayer;
    relationship: ProfileRelationship | null;
  } | null>(null);

  // Opening another profile starts fresh: its loading state, first tab and buttons.
  useEffect(() => {
    setIsLoading(true);
    // Back shows the page as first fetched, while the address knows the tab it was left on.
    setProfileTab(parseProfileTab(new URLSearchParams(window.location.search).get('tab')));
    setRelationship(null);
    setContact(null);
    setLocked(null);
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

  const load = useCallback(async () => {
    setError(null);
    setMissing(false);
    try {
      if (userId) {
        const result = await getPublicProfile(userId);
        setProfile(result.profile);
        setRelationship(result.relationship ?? null);
        setContact(result.contact ?? null);
      } else {
        setProfile((await getMyProfile()).profile);
      }
      setLocked(null);
    } catch (cause) {
      const privateProfile = privateProfileFrom(cause);
      if (privateProfile) setLocked(privateProfile);
      else {
        setMissing(cause instanceof ApiError && cause.status === 404);
        setError(errorMessage(cause, 'Could not load the profile.'));
      }
    } finally {
      setIsLoading(false);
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

  function pickShowcaseCard(userCardId: string) {
    if (showcaseSlot === null || !profile || isSavingShowcase) return;
    const picks = Array.from({ length: profile.showcase.slots }, () => '');
    profile.showcase.cards.forEach((card, index) => {
      if (card.userCardId !== userCardId) picks[card.slotIndex ?? index] = card.userCardId;
    });
    picks[showcaseSlot] = userCardId;
    void saveShowcase(picks, profile.showcase.theme);
  }

  /** Persist curated picks + theme (locked themes buy on save when affordable). */
  async function saveShowcase(cardIds: string[] | undefined, themeId: string) {
    if (isSavingShowcase) return;
    setIsSavingShowcase(true);
    try {
      const result = await updateShowcase({ cardIds, themeId });
      setCoins(result.coins);
      notify(
        result.purchasedTheme
          ? `Showcase saved - “${showcaseThemeById(result.purchasedTheme)?.name ?? 'Theme'}” unlocked.`
          : 'Showcase saved.',
        'success',
      );
      setShowcaseSlot(null);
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
        onChanged={() => void load()}
      />
    );
  }

  if (missing) {
    return (
      <EmptyState
        icon={<UserRound className="h-9 w-9 text-ink-muted" aria-hidden />}
        title={error ?? 'Player not found.'}
      />
    );
  }

  if (error || !profile) {
    return <LoadError message={error ?? 'Could not load the profile.'} onRetry={load} />;
  }

  return (
    <div className="space-y-6">
      {/* ------------------------------------------------------------ Header */}
      <div className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-4">
          <span className="relative shrink-0">
            <UserAvatar
              username={profile.user.username}
              src={profile.user.avatar}
              avatarCard={profile.user.avatarCard}
              size={56}
              roundedClass="rounded-2xl"
              textClassName="text-2xl"
            />
            {isSelf ? (
              <button
                type="button"
                onClick={() => void openPhotoPicker()}
                title="Change profile photo"
                aria-label="Change profile photo"
                className="tap-area absolute -bottom-1.5 -right-1.5 rounded-full bg-surface-raised p-1.5 text-ink-secondary ring-1 ring-surface-border transition-colors hover:text-ink"
              >
                <Camera className="h-3.5 w-3.5" aria-hidden />
              </button>
            ) : null}
          </span>
          <div className="min-w-0 flex-1">
            <h2 translate="no" className="truncate text-xl font-bold text-ink">
              {profile.user.username}
            </h2>
            {profile.user.isHouse || profile.user.isBot ? (
              <div className="mt-1 space-y-1">
                <HouseBadge />
                {profile.houseNote ? (
                  <p className="text-sm text-amber-800 dark:text-amber-100">{profile.houseNote}</p>
                ) : null}
              </div>
            ) : null}
            {profile.user.profileTitle ? (
              <p className="mt-0.5 text-sm font-medium text-amber-700 dark:text-amber-300">
                {profile.user.profileTitle}
              </p>
            ) : null}
            <p className="mt-1 text-sm text-ink-muted">
              {profile.joinedAt
                ? `Joined ${new Date(profile.joinedAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`
                : ''}
              {profile.lastSeenAt && Date.now() - new Date(profile.lastSeenAt).getTime() < 300_000
                ? `${profile.joinedAt ? ' · ' : ''}Online recently`
                : ''}
            </p>
            <p className="mt-0.5 text-sm text-ink-muted">
              {formatCount(profile.stats.cards, 'card')} ·{' '}
              {formatCount(
                profile.collectionStats?.totalUnique ?? profile.completion.owned,
                'unique card',
              )}{' '}
              collected
            </p>
          </div>
          {isSelf ? (
            <div className="ml-auto flex items-center gap-3 max-sm:ml-[72px] max-sm:w-[calc(100%-72px)] sm:min-w-44 sm:justify-end">
              <span className="text-right">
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
          ) : null}
        </div>
        {profile.collectionStats?.tagOptions.some((tag) => tag.cardCount > 0) ? (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-surface-border pt-3">
            {profile.collectionStats.tagOptions
              .filter((tag) => tag.cardCount > 0)
              .slice(0, 8)
              .map((tag) => (
                <span
                  key={tag.name}
                  className="rounded-full border px-2.5 py-1 text-xs font-medium"
                  style={{
                    color: tag.color,
                    borderColor: `${tag.color}90`,
                    backgroundColor: `${tag.color}30`,
                  }}
                >
                  {tag.name} ×{tag.cardCount}
                </span>
              ))}
          </div>
        ) : null}
        {visibilityFeedback ? (
          <div
            className={cn(
              'mt-4 flex justify-center',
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
          className="flex gap-1 rounded-xl bg-surface-sunken p-1 ring-1 ring-inset ring-surface-border"
          role="tablist"
          aria-label="Profile sections"
          onKeyDown={moveWithArrows}
        >
          {(
            [
              { id: 'showcase', label: 'Showcase', count: null },
              { id: 'collection', label: 'Collection', count: profile.stats.cards },
              { id: 'wishlist', label: 'Wishlist', count: profile.wishlistCount ?? null },
            ] as const
          ).map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={profileTab === entry.id}
              tabIndex={profileTab === entry.id ? 0 : -1}
              onClick={() => selectTab(entry.id)}
              className={cn(
                'flex-1 rounded-lg px-1 py-1.5 text-sm font-medium transition-colors sm:px-3',
                profileTab === entry.id
                  ? 'bg-surface-raised text-ink shadow'
                  : 'text-ink-muted hover:text-ink-body',
              )}
            >
              {entry.label}
              {entry.count !== null ? (
                <span className="ml-1.5 font-mono text-xs tabular-nums text-ink-muted max-[400px]:ml-0 max-[400px]:block">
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
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <StatTile
              icon={<BookMarked className="h-4 w-4 text-blue-400" aria-hidden />}
              label="Cards"
              value={profile.stats.cards}
            />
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
              label="Trades completed"
              value={profile.stats.tradesCompleted}
            />
          </div>

          {/* ----------------------------------------------------------- Showcase */}
          <ProfileShowcaseComponent
            showcase={profile.showcase}
            isSelf={isSelf}
            onEdit={SHOWCASE_THEMES_OPEN ? () => setEditingShowcase(true) : undefined}
            onPickSlot={(slot) => {
              if (!isSavingShowcase) setShowcaseSlot(slot);
            }}
            onRemoveSlot={(slot) => {
              const picks = Array.from({ length: profile.showcase.slots }, () => '');
              profile.showcase.cards.forEach((c, i) => {
                picks[c.slotIndex ?? i] = c.userCardId;
              });
              picks[slot] = '';
              void saveShowcase(picks, profile.showcase.theme);
            }}
            onRename={async (index, name) => {
              try {
                await renameGallery(index, name);
                await load();
                return true;
              } catch (e) {
                notify(errorMessage(e, 'Could not rename the gallery.'));
                return false;
              }
            }}
          />

          {/* --------------------------------------------------------- Completion */}
          <section className="panel space-y-2 p-4" aria-label="Collection completion">
            <h3 className="text-sm font-semibold text-ink">Collection completion</h3>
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
          {isSelf ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Link
                href="/collection"
                className="panel flex min-h-24 flex-col items-center justify-center gap-2 text-sm font-medium text-ink-body transition-colors hover:border-emerald-500/40 hover:text-ink"
              >
                <BookMarked className="h-6 w-6 text-emerald-400" aria-hidden />
                My Collection
              </Link>
              <Link
                href="/friends"
                className="panel flex min-h-24 flex-col items-center justify-center gap-2 text-sm font-medium text-ink-body transition-colors hover:border-emerald-500/40 hover:text-ink"
              >
                <UserRound className="h-6 w-6 text-emerald-400" aria-hidden />
                My Friends
              </Link>
            </div>
          ) : null}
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
          <ProfileCollectionTab userId={ownerId} isSelf={isSelf} />
        </div>
      ) : null}

      {ownerId && profileTab === 'wishlist' ? (
        <ProfileWishlistTab userId={ownerId} isSelf={isSelf} />
      ) : null}

      {/* ----------------------------------------------------- Photo modals */}
      {isSelf && photoView === 'picker' ? (
        <OwnedCardPicker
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
          onClear={profile.user.avatarCard ? () => void removePhoto() : undefined}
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
      {isSelf && editingShowcase ? (
        <ProfileShowcaseEditModal
          showcase={profile.showcase}
          isSaving={isSavingShowcase}
          onSave={(themeId) => void saveShowcase(undefined, themeId)}
          onClose={() => setEditingShowcase(false)}
        />
      ) : null}
      {isSelf && showcaseSlot !== null ? (
        <OwnedCardPicker
          busy={isSavingShowcase}
          onClose={() => setShowcaseSlot(null)}
          onSelect={(card) => pickShowcaseCard(card.userCardId)}
          onClear={
            profile.showcase.cards.some((card, index) => (card.slotIndex ?? index) === showcaseSlot)
              ? () => pickShowcaseCard('')
              : undefined
          }
        />
      ) : null}
    </div>
  );
}

function StatTile({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <div className="panel flex items-center gap-3 p-3">
      <span className="shrink-0">{icon}</span>
      <span>
        <span className="block font-mono text-lg font-semibold tabular-nums text-ink">
          {formatNumber(value)}
        </span>
        <span className="block text-[11px] uppercase tracking-wider text-ink-muted">{label}</span>
      </span>
    </div>
  );
}
