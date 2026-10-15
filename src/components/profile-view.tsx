'use client';

/**
 * components/profile-view.tsx
 * ---------------------------------------------------------------------------
 * The player showcase: Dex level with progress, lifetime stats, top-5 cards
 * and catalogue completion.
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
  removeUserAvatar,
  setUserAvatar,
  renameGallery,
  setProfileVisibility,
  updateShowcase,
  type PlayerProfileView,
} from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { UserAvatar } from './user-avatar';
import { WikicoinIcon } from './wikicoin-icon';
import { ProfileCollectionTab } from './profile-collection-tab';
import { ProfileWishlistTab } from './profile-wishlist-tab';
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

export function ProfileView({ userId }: { userId: string | null }) {
  const { data: session, status } = useSession();
  const { notify } = useToast();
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

  // Showcase curation (self only): edit modal over the frame, coin unlocks
  // for extra slots. Public visitors see the same frame read-only.
  const [showcaseSlot, setShowcaseSlot] = useState<number | null>(null);
  const [showcaseEditing, setShowcaseEditing] = useState(false);
  const [isSavingShowcase, setIsSavingShowcase] = useState(false);

  // Public profiles split into tabs; the self view keeps its single scroll.
  const [profileTab, setProfileTab] = useState<'showcase' | 'collection' | 'wishlist'>('showcase');
  const { setCoins } = usePlayer();

  const isSelf = !userId || userId === session?.user?.id;

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = userId ? await getPublicProfile(userId) : await getMyProfile();
      setProfile(result.profile);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not load the profile.'));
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
  async function saveShowcase(cardIds: string[], themeId: string) {
    if (isSavingShowcase) return;
    setIsSavingShowcase(true);
    try {
      const result = await updateShowcase({ cardIds, themeId });
      setCoins(result.coins);
      notify(
        result.purchasedTheme
          ? `Showcase saved - “${result.purchasedTheme}” unlocked.`
          : 'Showcase saved.',
        'success',
      );
      setShowcaseEditing(false);
      setShowcaseSlot(null);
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
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Loading profile</span>
      </div>
    );
  }

  if (!userId && !session?.user) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <UserRound className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-white">Sign in to see your profile</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
            Sign in to view your profile.
          </p>
        </div>
        <Link href="/login?callbackUrl=/profile" className="btn-primary">
          <LogIn className="h-4 w-4" aria-hidden />
          Sign in
        </Link>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <p
        role="alert"
        className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
      >
        {error ?? 'Player not found.'}
      </p>
    );
  }

  const progress =
    profile.levelProgress.needed > 0
      ? Math.round((profile.levelProgress.current / profile.levelProgress.needed) * 100)
      : 100;

  return (
    <div className="space-y-6">
      {/* ------------------------------------------------------------ Header */}
      <div className="panel flex flex-wrap items-center gap-4 p-4">
        {' '}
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
              className="absolute -bottom-1.5 -right-1.5 rounded-full bg-surface-raised p-1.5 text-slate-300 ring-1 ring-surface-border transition-colors hover:text-white"
            >
              <Camera className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-bold text-white">{profile.user.username}</h2>
          <p className="font-mono text-xs tabular-nums text-slate-400">
            Level {profile.level} · {formatNumber(profile.experience)} XP
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {formatNumber(profile.stats.cards)} cards
            {profile.joinedAt
              ? ` · Joined ${new Date(profile.joinedAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`
              : ''}
            {profile.lastSeenAt && Date.now() - new Date(profile.lastSeenAt).getTime() < 300_000
              ? ' · Online recently'
              : ''}
          </p>
          {isSelf ? (
            <label className="mt-2 flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={profile.public !== false}
                onChange={async (e) => {
                  try {
                    await setProfileVisibility(e.target.checked);
                    await load();
                  } catch (cause) {
                    notify(errorMessage(cause, 'Could not change visibility.'));
                  }
                }}
              />
              {profile.public === false ? 'Friends only' : 'Visible to everyone'}
            </label>
          ) : null}
          <div
            className="mt-2 h-2 w-full max-w-xs overflow-hidden rounded-full bg-surface-sunken"
            role="img"
            aria-label={`Level ${profile.level}, ${progress}% to next`}
          >
            <div
              className="h-full bg-gradient-to-r from-blue-500 to-violet-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
        <dl className="flex gap-5 text-sm">
          <div className="text-center">
            <dt className="text-[11px] uppercase tracking-wider text-slate-500">Cards</dt>
            <dd className="font-mono text-lg font-semibold tabular-nums text-white">
              {formatNumber(profile.stats.cards)}
            </dd>
          </div>
          <div className="text-center">
            <dt className="text-[11px] uppercase tracking-wider text-slate-500">Completion</dt>
            <dd className="font-mono text-lg font-semibold tabular-nums text-amber-300">
              {profile.completion.percent}%
            </dd>
          </div>
        </dl>
      </div>

      {/* --------------------------------------------- Showcase / collection */}
      {!isSelf && userId ? (
        <div
          className="flex gap-1 rounded-xl bg-surface-sunken p-1 ring-1 ring-inset ring-surface-border"
          role="tablist"
          aria-label="Profile sections"
        >
          {(
            [
              { id: 'showcase', label: 'Showcase' },
              { id: 'collection', label: 'Collection' },
              { id: 'wishlist', label: 'Wishlist' },
            ] as const
          ).map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={profileTab === entry.id}
              onClick={() => setProfileTab(entry.id)}
              className={cn(
                'flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                profileTab === entry.id
                  ? 'bg-surface-raised text-white shadow'
                  : 'text-slate-400 hover:text-slate-200',
              )}
            >
              {entry.label}
            </button>
          ))}
        </div>
      ) : null}

      {(isSelf || profileTab === 'showcase') && (
        <>
          <section className="panel space-y-3 p-4" aria-label="Collection story">
            <h3 className="font-semibold text-white">
              {isSelf ? 'Your collection story' : 'Collection story'}
            </h3>
            <p className="text-sm text-slate-400">
              {formatNumber(profile.collectionStats?.totalUnique ?? profile.completion.owned)}{' '}
              unique cards ·{' '}
              {formatNumber(
                Math.max(
                  0,
                  profile.stats.cards -
                    (profile.collectionStats?.totalUnique ?? profile.completion.owned),
                ),
              )}{' '}
              extra copies
            </p>
            <div className="flex flex-wrap gap-2">
              {profile.collectionStats?.tagOptions
                .filter((t) => t.cardCount > 0)
                .slice(0, 8)
                .map((t) => (
                  <span
                    key={t.name}
                    className="rounded-full border px-3 py-1 text-xs"
                    style={{ color: t.color, borderColor: t.color }}
                  >
                    {t.name} ×{t.cardCount}
                  </span>
                ))}
            </div>
            {isSelf ? (
              <div className="flex gap-3">
                <Link href="/collection" className="btn-ghost">
                  My collection
                </Link>
                <Link href="/friends" className="btn-ghost">
                  My friends
                </Link>
              </div>
            ) : null}
          </section>
          {/* -------------------------------------------------------------- Stats */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <StatTile
              icon={<BookMarked className="h-4 w-4 text-blue-400" aria-hidden />}
              label="Cards"
              value={profile.stats.cards}
            />
            <StatTile
              icon={<Swords className="h-4 w-4 text-red-400" aria-hidden />}
              label="Duels played"
              value={profile.stats.duelsPlayed}
            />
            <StatTile
              icon={<Trophy className="h-4 w-4 text-amber-400" aria-hidden />}
              label="Duels won"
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
            isUnlocking={false}
            onPickSlot={(slot) => {
              if (!isSavingShowcase) setShowcaseSlot(slot);
            }}
            onEdit={() => setShowcaseEditing(true)}
            onUnlock={() => {}}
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
              } catch (e) {
                notify(errorMessage(e, 'Could not rename the gallery.'));
              }
            }}
          />

          {/* --------------------------------------------------------- Completion */}
          <section className="panel space-y-2 p-4" aria-label="Collection completion">
            <h3 className="text-sm font-semibold text-white">Collection completion</h3>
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
            <p className="font-mono text-xs tabular-nums text-slate-400">
              {formatNumber(profile.completion.owned)} / {formatNumber(profile.completion.total)}{' '}
              cards in the catalog
            </p>
          </section>
        </>
      )}

      {!isSelf && userId && profileTab === 'collection' ? (
        <ProfileCollectionTab userId={userId} />
      ) : null}

      {!isSelf && userId && profileTab === 'wishlist' ? (
        <ProfileWishlistTab userId={userId} isSelf={false} />
      ) : null}

      {isSelf && session?.user?.id ? (
        <section aria-label="Wishlist" className="space-y-3">
          <h3 className="text-sm font-semibold text-white">Wishlist</h3>
          <ProfileWishlistTab userId={session.user.id} isSelf />
        </section>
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
          current={profile.user.avatarCard}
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
      {isSelf && showcaseSlot !== null ? (
        <OwnedCardPicker
          busy={isSavingShowcase}
          onClose={() => setShowcaseSlot(null)}
          onSelect={(card) => pickShowcaseCard(card.userCardId)}
          onClear={() => pickShowcaseCard('')}
        />
      ) : null}
      {isSelf && showcaseEditing ? (
        <ProfileShowcaseEditModal
          showcase={profile.showcase}
          onSave={(cardIds, themeId) => void saveShowcase(cardIds, themeId)}
          isSaving={isSavingShowcase}
          onClose={() => setShowcaseEditing(false)}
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
        <span className="block font-mono text-lg font-semibold tabular-nums text-white">
          {formatNumber(value)}
        </span>
        <span className="block text-[11px] uppercase tracking-wider text-slate-500">{label}</span>
      </span>
    </div>
  );
}
