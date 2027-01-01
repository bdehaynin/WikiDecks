'use client';

/**
 * components/profile-customize.tsx
 * ---------------------------------------------------------------------------
 * The Customize screen: a live preview of the profile, then one tab each for
 * the cover, title, badges and picture frame. Nothing changes on the profile
 * until Save, which sends every choice at once.
 */

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Check, Loader2, Lock } from 'lucide-react';

import { achievementByCode } from '@/lib/achievements';
import {
  errorMessage,
  getCollection,
  getCustomizationOptions,
  saveCustomization,
  type CollectionCard,
  type CustomizationOptions,
  type PlayerProfileView,
} from '@/lib/api-client';
import { AVATAR_FOCAL_DEFAULT, type AvatarCardView } from '@/lib/avatar';
import { cn } from '@/lib/cn';
import {
  AVATAR_FRAMES,
  MAX_PINNED_BADGES,
  WORLD_FIRST_BADGE,
  type AvatarFrame,
} from '@/lib/profile-customization';

import { moveWithArrows } from './keyboard-groups';
import { LoadError } from './load-error';
import { ModalShell } from './modal-shell';
import { OwnedCardPicker } from './owned-card-picker';
import { BadgeMedal } from './profile-badge';
import { ProfileHero } from './profile-hero';
import { SECTION_TABS, sectionTab } from './section-tabs';
import { useToast } from './toast-provider';
import { UserAvatar } from './user-avatar';

const TABS = [
  { id: 'cover', label: 'Cover' },
  { id: 'title', label: 'Title' },
  { id: 'badges', label: 'Badges' },
  { id: 'frame', label: 'Frame' },
] as const;
type Tab = (typeof TABS)[number]['id'];

/** Covers offered without opening the full picker: the player's rarest cards with a picture. */
const SUGGESTED_COVERS = 6;

function asCover(card: CollectionCard): AvatarCardView {
  return {
    cardId: card.id,
    displayTitle: card.displayTitle,
    snippet: card.snippet,
    categories: card.categories,
    imageUrl: card.imageUrl,
    focalX: AVATAR_FOCAL_DEFAULT,
    focalY: AVATAR_FOCAL_DEFAULT,
    ...(card.isSensitive === undefined ? {} : { isSensitive: card.isSensitive }),
  };
}

/** One choice in a list: a button that is either on or off. */
function Choice({
  on,
  onClick,
  disabled = false,
  className,
  children,
}: {
  on: boolean;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'relative rounded-xl bg-surface-sunken text-left ring-1 ring-inset ring-surface-border transition-colors',
        'enabled:hover:bg-surface-raised disabled:opacity-50',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400',
        on && '!ring-2 !ring-emerald-500',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** A row with a picture, a name, a small line and a tick. */
function ChoiceRow({
  picture,
  name,
  detail,
  ...choice
}: {
  picture?: ReactNode;
  name: string;
  detail?: string | null;
  on: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Choice {...choice} className="flex min-h-14 w-full items-center gap-3 px-3 py-2">
      {picture}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-ink">{name}</span>
        {detail ? <span className="block text-xs text-ink-muted">{detail}</span> : null}
      </span>
      {choice.on ? <Check className="h-4 w-4 text-ink-accent" aria-hidden /> : null}
    </Choice>
  );
}

function NothingYet({ children, href, link }: { children: string; href: string; link: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-8 text-center text-sm text-ink-muted">
      <p>{children}</p>
      <Link href={href} className="btn-ghost">
        {link}
      </Link>
    </div>
  );
}

export function ProfileCustomize({
  profile,
  onClose,
  onSaved,
}: {
  profile: PlayerProfileView;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const { user } = profile;
  const [tab, setTab] = useState<Tab>('cover');
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);

  const [cover, setCover] = useState<AvatarCardView | null>(profile.cover ?? null);
  const [title, setTitle] = useState<string | null>(user.profileTitle ?? null);
  const [badges, setBadges] = useState((profile.badges ?? []).map((badge) => badge.code));
  const [frame, setFrame] = useState<string | null>(user.avatarCard?.frame ?? null);

  const [options, setOptions] = useState<CustomizationOptions | null>(null);
  const [suggested, setSuggested] = useState<AvatarCardView[]>([]);
  const [noCards, setNoCards] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    setError(null);
    getCustomizationOptions()
      .then((result) => {
        if (!stale) setOptions(result);
      })
      .catch((cause) => {
        if (!stale) setError(errorMessage(cause, 'Could not load your choices.'));
      });
    // Only a shortcut: without it the full picker is still there.
    getCollection({ sort: 'rarity', limit: 40, offset: 0, piles: true, facets: false })
      .then((result) => {
        if (stale) return;
        setNoCards(result.cards.length === 0);
        const unique = new Map(result.cards.map((card) => [card.id, card]));
        setSuggested(
          [...unique.values()]
            .filter((card) => card.imageUrl && !card.isSensitive)
            .slice(0, SUGGESTED_COVERS)
            .map(asCover),
        );
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [attempt]);

  function toggleBadge(code: string) {
    setBadges((current) =>
      current.includes(code) ? current.filter((entry) => entry !== code) : [...current, code],
    );
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      await saveCustomization({
        cover: cover?.cardId ? { cardId: cover.cardId, focalY: cover.focalY } : null,
        title,
        badges,
        frame,
      });
      notify('Profile saved.', 'success');
      onSaved();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not save your profile.'));
      setSaving(false);
    }
  }

  if (picking) {
    return (
      <OwnedCardPicker
        title="Choose a cover"
        byArticle
        onClose={() => setPicking(false)}
        unavailableReason={(card) => (card.imageUrl ? null : 'No picture')}
        onSelect={(card) => {
          setCover(asCover(card));
          setPicking(false);
        }}
      />
    );
  }

  const framed = (code: string | null): AvatarCardView => ({
    ...(user.avatarCard ?? {
      cardId: null,
      displayTitle: '',
      imageUrl: null,
      focalX: AVATAR_FOCAL_DEFAULT,
      focalY: AVATAR_FOCAL_DEFAULT,
    }),
    frame: code,
  });

  function frameTile(entry: AvatarFrame | null) {
    const code = entry?.code ?? null;
    const achievement = code ? achievementByCode(code) : null;
    const earned = code === null || Boolean(options?.frames.includes(code));
    return (
      <li key={code ?? 'none'}>
        <Choice
          on={frame === code}
          disabled={!earned}
          onClick={() => setFrame(code)}
          className="flex h-full w-full flex-col items-center gap-2 p-3 !text-center disabled:!opacity-100"
        >
          <span className="relative">
            <span className={cn(!earned && 'opacity-60')}>
              <UserAvatar
                username={user.username}
                src={user.avatar}
                avatarCard={framed(code)}
                size={64}
                roundedClass="rounded-2xl"
                textClassName="text-2xl"
              />
            </span>
            {earned ? null : (
              <span className="absolute -bottom-1 -right-1 rounded-full bg-slate-900 p-1 text-white ring-2 ring-[var(--panel-solid)]">
                <Lock className="h-3 w-3" aria-label="Locked" />
              </span>
            )}
          </span>
          <span className="text-sm font-semibold text-ink">{achievement?.name ?? 'No frame'}</span>
          {achievement ? (
            <span className="text-xs text-ink-muted">{achievement.description}</span>
          ) : null}
        </Choice>
      </li>
    );
  }

  const earnedFrames = AVATAR_FRAMES.filter((entry) => options?.frames.includes(entry.code));
  const lockedFrames = AVATAR_FRAMES.filter((entry) => !options?.frames.includes(entry.code));

  return (
    <ModalShell
      title="Customize profile"
      onClose={() => {
        if (!saving) onClose();
      }}
      sheet="themed"
      wide
      className="h-[calc(100dvh-2rem)] sm:h-[46rem] sm:max-w-xl"
    >
      <div className="flex min-h-0 flex-1 flex-col short:overflow-y-auto">
        <div className="mx-4 mt-2 shrink-0 overflow-hidden rounded-2xl ring-1 ring-inset ring-surface-border">
          <ProfileHero
            preview
            username={user.username}
            avatar={user.avatar}
            avatarCard={framed(frame)}
            cover={cover}
            title={title}
            badges={badges.map((code) =>
              code === WORLD_FIRST_BADGE
                ? {
                    code,
                    count:
                      options?.worldFirsts ??
                      profile.badges?.find((badge) => badge.code === code)?.count ??
                      0,
                  }
                : { code },
            )}
          />
        </div>

        <div className="shrink-0 px-4 py-3">
          <div
            role="tablist"
            aria-label="What to customize"
            className={cn(SECTION_TABS, 'sm:!w-full')}
            onKeyDown={moveWithArrows}
          >
            {TABS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={tab === entry.id}
                tabIndex={tab === entry.id ? 0 : -1}
                onClick={() => setTab(entry.id)}
                className={cn(sectionTab(tab === entry.id), 'min-h-10 sm:!flex-1')}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>

        <div
          role="tabpanel"
          aria-label={TABS.find((entry) => entry.id === tab)?.label}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-1 short:flex-none short:overflow-visible"
        >
          {tab === 'cover' ? (
            <div className="space-y-4">
              {cover ? (
                <div className="flex items-center gap-3 text-sm text-ink-body">
                  <label htmlFor="cover-position">Position</label>
                  <input
                    id="cover-position"
                    type="range"
                    min={0}
                    max={100}
                    value={cover.focalY}
                    onChange={(event) => setCover({ ...cover, focalY: Number(event.target.value) })}
                    className="h-8 min-w-0 flex-1 accent-emerald-500"
                  />
                  <button type="button" className="btn-ghost" onClick={() => setCover(null)}>
                    Remove
                  </button>
                </div>
              ) : null}
              {suggested.length > 0 ? (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {suggested.map((card) => (
                    <li key={card.cardId}>
                      <Choice
                        on={cover?.cardId === card.cardId}
                        onClick={() => {
                          if (cover?.cardId !== card.cardId) setCover(card);
                        }}
                        className="block w-full p-0.5"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element -- Wikipedia/Commons artwork URL */}
                        <img
                          src={card.imageUrl ?? ''}
                          alt=""
                          loading="lazy"
                          className="h-20 w-full rounded-t-[10px] object-cover"
                        />
                        <span className="block truncate px-2.5 py-2 text-xs font-semibold text-ink">
                          {card.displayTitle}
                        </span>
                      </Choice>
                    </li>
                  ))}
                </ul>
              ) : null}
              {noCards ? (
                <NothingYet href="/pack" link="Open a pack">
                  Your cover comes from a card you own.
                </NothingYet>
              ) : (
                <button type="button" className="btn-ghost w-full" onClick={() => setPicking(true)}>
                  Choose from all my cards
                </button>
              )}
            </div>
          ) : error ? (
            <LoadError message={error} onRetry={() => setAttempt((count) => count + 1)} />
          ) : !options ? (
            <div className="flex justify-center py-10" aria-busy="true">
              <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
              <span className="sr-only">Loading your choices</span>
            </div>
          ) : tab === 'title' ? (
            options.titles.length === 0 ? (
              <NothingYet href="/collection/sets" link="See the sets">
                Finish a set to earn your first title.
              </NothingYet>
            ) : (
              <ul className="space-y-2">
                {options.titles.map((entry) => (
                  <li key={entry.title}>
                    <ChoiceRow
                      name={entry.title}
                      detail={entry.from}
                      on={title === entry.title}
                      onClick={() => setTitle(entry.title)}
                    />
                  </li>
                ))}
                <li>
                  <ChoiceRow name="No title" on={title === null} onClick={() => setTitle(null)} />
                </li>
              </ul>
            )
          ) : tab === 'badges' ? (
            options.badges.length === 0 ? (
              <NothingYet href="/rewards" link="See the achievements">
                Complete an achievement to earn your first badge.
              </NothingYet>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-ink-muted" aria-live="polite">
                  {badges.length} of {MAX_PINNED_BADGES} chosen
                </p>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {options.badges.map((badge) => {
                    const on = badges.includes(badge.code);
                    return (
                      <li key={badge.code}>
                        <ChoiceRow
                          picture={<BadgeMedal kind={badge.kind} className="h-9 w-9" />}
                          name={badge.name}
                          detail={badge.description}
                          on={on}
                          disabled={!on && badges.length >= MAX_PINNED_BADGES}
                          onClick={() => toggleBadge(badge.code)}
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
            )
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {frameTile(null)}
              {[...earnedFrames, ...lockedFrames].map(frameTile)}
            </ul>
          )}
        </div>
      </div>

      <div className="flex shrink-0 justify-end gap-2 border-t border-surface-border px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          className="btn-ghost max-sm:flex-1"
          disabled={saving}
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          type="button"
          className="btn-primary max-sm:flex-1 sm:min-w-32"
          disabled={saving}
          onClick={() => void save()}
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </div>
    </ModalShell>
  );
}
