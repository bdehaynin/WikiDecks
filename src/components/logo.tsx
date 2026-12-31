'use client';

import Image from 'next/image';

import { cn } from '@/lib/cn';
import { EarlyLink } from './early-link';
import { useTheme } from './theme-provider';

/**
 * components/logo.tsx
 * ---------------------------------------------------------------------------
 * The WikiDecks logo: the `mark-13a` card mark (two layered, tilted cards -
 * `public/brand/mark-13a-light.svg` / `-dark.svg`, swapped by theme), followed
 * by the "WikiDecks" wordmark in Nunito 900. "Wiki" follows the theme ink
 * colour; "Decks" stays the brand accent blue in both themes.
 *
 * Native mark is a 64x64 square; `size` is the mark's rendered height in px
 * and the wordmark scales to match.
 */

const NATIVE_SIZE = 64;
const ACCENT = '#0284C7';

export function Logo({
  size = 40,
  markOnly = false,
  wordFrom,
  href = '/',
  className,
}: {
  /** Height (and width) of the mark in px; the wordmark scales with it. */
  size?: number;
  /** Render just the card mark (compact headers, small screens). */
  markOnly?: boolean;
  /** Leave the wordmark out below this breakpoint. */
  wordFrom?: 'sm';
  href?: string;
  className?: string;
}) {
  const { resolved } = useTheme();
  const scale = size / NATIVE_SIZE;
  const wordmarkPx = 30 * scale;
  const gapPx = 10 * scale;
  const src = resolved === 'dark' ? '/brand/mark-13a-dark.svg' : '/brand/mark-13a-light.svg';

  return (
    <EarlyLink
      href={href}
      aria-label="WikiDecks home"
      className={cn('inline-flex items-center', className)}
      style={{ gap: `${gapPx}px` }}
    >
      <Image
        src={src}
        alt="WikiDecks"
        width={size}
        height={size}
        priority
        style={{ flex: 'none', width: size, height: size }}
      />
      {markOnly ? null : (
        <span
          aria-hidden
          className={cn('whitespace-nowrap', wordFrom === 'sm' && 'max-sm:hidden')}
          style={{
            fontFamily: 'var(--font-nunito), Nunito, ui-sans-serif, system-ui, sans-serif',
            fontWeight: 900,
            fontSize: `${wordmarkPx}px`,
            letterSpacing: `${-0.4 * scale}px`,
            lineHeight: 1,
            color: 'var(--ink)',
          }}
        >
          Wiki<span style={{ color: ACCENT }}>Decks</span>
        </span>
      )}
    </EarlyLink>
  );
}
