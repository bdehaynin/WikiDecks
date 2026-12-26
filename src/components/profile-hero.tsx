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
  /** Button beside the name. */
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
    // The cover sits behind the header, so choosing one never pushes the showcase down.
    <div
      className={cn(
        covered &&
          'always-dark relative isolate overflow-hidden rounded-t-[13px] [--muted:#d5dce6] [--text2:#e2e8f0] last:rounded-b-[13px]',
      )}
    >
      {cover && coverUrl && covered ? (
        <div aria-hidden className="absolute inset-0 -z-10 bg-black">
          {/* eslint-disable-next-line @next/next/no-img-element -- Wikipedia/Commons artwork URL */}
          <img
            {...picture}
            src={coverUrl}
            alt=""
            data-testid="profile-cover"
            style={{ objectPosition: `50% ${cover.focalY}%` }}
            className={cn('h-full w-full object-cover', blurred && 'scale-125 blur-2xl')}
          />
          {/* Keeps the text readable over a bright picture. */}
          <div className="absolute inset-0 bg-black/60 sm:bg-transparent sm:bg-gradient-to-r sm:from-black/75 sm:via-black/55 sm:to-black/45" />
        </div>
      ) : null}
      <div className={cn('space-y-3', preview ? 'px-4 py-3' : 'p-4 sm:p-5')}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <span className="relative h-fit shrink-0">
            <UserAvatar
              username={username}
              src={avatar}
              avatarCard={avatarCard}
              size={avatarCard?.frame ? 80 : 56}
              roundedClass="rounded-2xl"
              textClassName="text-2xl"
            />
            {avatarAction}
          </span>
          <div className="min-w-0 flex-1">
            <Name translate="no" className="truncate font-display text-xl font-bold text-ink">
              {username}
            </Name>
            {title ? (
              <p className="mt-0.5 text-sm font-medium text-amber-700 dark:text-amber-300 [.always-dark_&]:text-amber-300">
                {title}
              </p>
            ) : null}
            {children}
          </div>
          {action ? <div className="max-sm:self-start">{action}</div> : null}
          {aside}
        </div>
        <ProfileBadges badges={badges} />
      </div>
    </div>
  );
}
