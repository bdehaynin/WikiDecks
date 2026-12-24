'use client';

/**
 * components/user-avatar.tsx
 * ---------------------------------------------------------------------------
 * The single avatar renderer: card photo first, legacy URL second, username
 * initial last.
 *
 * A card photo (`AvatarCardView`) wins over the legacy `avatar` URL because
 * it is the player's explicit choice; its saved focal point renders as CSS
 * `object-position: X% Y%` so the circular crop frames the subject the way
 * the Framing Adjustment modal previewed it. Plain `<img>` (not
 * `next/image`) because artwork hosts are user-supplied remote URLs outside
 * the image allow-list - same rationale as the avatars this replaces.
 */

import { UserRound } from 'lucide-react';

import { avatarObjectPosition, type AvatarCardView } from '@/lib/avatar';
import { cn } from '@/lib/cn';
import { useArtworkBlur, useBlockedWords } from '@/lib/settings';
import { matchesBlockedWords } from '@/lib/content-preferences';
import { usePictureFailed } from './use-picture-failed';

interface UserAvatarProps {
  username: string;
  /** Legacy remote-URL avatar (OAuth / pre-card era). */
  src?: string | null | undefined;
  /** Card photo with its saved frame. Takes precedence over `src`. */
  avatarCard?: AvatarCardView | null | undefined;
  /** Diameter in px (the element stays square; callers set font via `textClassName`). */
  size?: number;
  /** Corner style; circular by default, the profile header passes `rounded-2xl`. */
  roundedClass?: string;
  className?: string;
  textClassName?: string;
}

export function UserAvatar({
  username,
  src,
  avatarCard,
  size = 32,
  roundedClass = 'rounded-full',
  className,
  textClassName,
}: UserAvatarProps) {
  const cardUrl = avatarCard?.imageUrl ?? null;
  const [blurArtwork] = useArtworkBlur();
  const [words] = useBlockedWords();
  const blurred =
    blurArtwork &&
    !!avatarCard &&
    (avatarCard.isSensitive === true ||
      matchesBlockedWords(
        words,
        avatarCard.displayTitle,
        avatarCard.snippet,
        ...(avatarCard.categories ?? []),
      ));
  const url = cardUrl ?? src ?? null;
  const { failed, picture } = usePictureFailed(url);

  if (url && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- user-supplied remote URL
      <img
        {...picture}
        src={url}
        alt=""
        width={size}
        height={size}
        style={
          avatarCard
            ? {
                width: size,
                height: size,
                objectPosition: avatarObjectPosition(avatarCard.focalX, avatarCard.focalY),
              }
            : { width: size, height: size }
        }
        className={cn(
          'shrink-0 object-cover ring-1 ring-white/20',
          blurred && 'blur-[8px]',
          roundedClass,
          className,
        )}
      />
    );
  }

  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={cn(
        'flex shrink-0 items-center justify-center bg-blue-600/30 font-semibold uppercase text-blue-700 ring-1 ring-blue-500/40 dark:text-blue-200',
        roundedClass,
        textClassName ?? 'text-xs',
        className,
      )}
      translate="no"
    >
      {username?.charAt(0) || <UserRound className="h-3 w-3" />}
    </span>
  );
}
