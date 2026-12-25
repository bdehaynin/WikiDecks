'use client';

/**
 * components/profile-hero.tsx
 * ---------------------------------------------------------------------------
 * The top of a profile: cover, picture, name, title and badges. The profile
 * page and the live preview on the Customize screen draw the same component,
 * so the preview cannot differ from the result.
 */

import type { ReactNode } from 'react';

import type { AvatarCardView } from '@/lib/avatar';
import { cn } from '@/lib/cn';
import type { PinnedBadge } from '@/lib/profile-customization';

import { ProfileBadges } from './profile-badge';
import { usePictureFailed } from './use-picture-failed';
import { usePictureBlurred, UserAvatar } from './user-avatar';

export function ProfileHero({
  username,
  avatar,
  avatarCard,
  cover,
  title,
  badges,
  avatarAction,
  action,
  aside,
  preview = false,
  children,
}: {
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  cover: AvatarCardView | null;
  title: string | null;
  badges: readonly PinnedBadge[];
  /** Small button on the picture's corner. */
  avatarAction?: ReactNode;
  /** Button on the cover, or beside the name without one. */
  action?: ReactNode;
  /** Right side on a computer, under everything on a phone. */
  aside?: ReactNode;
  /** The smaller drawing on the Customize screen. */
  preview?: boolean;
  /** Lines under the title. */
  children?: ReactNode;
}) {
  const coverUrl = cover?.imageUrl ?? null;
  const { failed, picture } = usePictureFailed(coverUrl);
  const blurred = usePictureBlurred(cover);
  const covered = Boolean(coverUrl) && !failed;
  const Name = preview ? 'p' : 'h2';

  return (
    <>
      {cover && coverUrl && covered ? (
        <div
          className={cn(
            'relative overflow-hidden bg-surface-sunken',
            preview ? 'h-28 sm:h-36' : 'h-36 rounded-t-2xl sm:h-52',
          )}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- Wikipedia/Commons artwork URL */}
          <img
            {...picture}
            src={coverUrl}
            alt=""
            data-testid="profile-cover"
            style={{ objectPosition: `50% ${cover.focalY}%` }}
            className={cn('h-full w-full object-cover', blurred && 'scale-125 blur-2xl')}
          />
          {action ? <div className="absolute right-3 top-3">{action}</div> : null}
        </div>
      ) : null}
      <div className={cn('space-y-3', preview ? 'px-4 pb-3' : 'p-4 sm:p-5', covered && '!pt-0')}>
        <div className={cn('flex flex-wrap gap-x-4 gap-y-3', !covered && 'items-center')}>
          <span
            className={cn(
              'relative h-fit shrink-0',
              covered && '-mt-8',
              !covered && preview && 'mt-3',
            )}
          >
            <UserAvatar
              username={username}
              src={avatar}
              avatarCard={avatarCard}
              size={covered || avatarCard?.frame ? 80 : 56}
              roundedClass="rounded-2xl"
              textClassName="text-2xl"
            />
            {avatarAction}
          </span>
          <div className={cn('min-w-0 flex-1', (covered || preview) && 'pt-3')}>
            <Name translate="no" className="truncate font-display text-xl font-bold text-ink">
              {username}
            </Name>
            {title ? (
              <p className="mt-0.5 text-sm font-medium text-amber-700 dark:text-amber-300">
                {title}
              </p>
            ) : null}
            {children}
          </div>
          {action && !covered ? <div className="max-sm:w-full">{action}</div> : null}
          {aside}
        </div>
        <ProfileBadges badges={badges} />
      </div>
    </>
  );
}
