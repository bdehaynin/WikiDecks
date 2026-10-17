import Link from 'next/link';

import { cn } from '@/lib/cn';

/**
 * components/logo.tsx
 * ---------------------------------------------------------------------------
 * The one WikiDecks logo: a portrait trading-card mark with a "W", followed
 * by the "WikiDecks" wordmark. Real markup (not an image) so "Wiki" follows
 * the theme foreground (`text-white`, which the light theme remaps) while
 * "Decks" stays the brand green. Static copies live in `public/brand/`.
 *
 * Native design size is a 42x56 mark; `size` is the mark height in px and
 * everything else scales from it, so `size={56}` is the exact spec.
 */

const NATIVE_HEIGHT = 56;
const BRAND = '#4fe0a8';
const INK = '#0b2a1f';

export function Logo({
  size = NATIVE_HEIGHT,
  markOnly = false,
  href = '/',
  className,
}: {
  /** Height of the card mark in px; the whole logo scales proportionally. */
  size?: number;
  /** Render just the card mark (compact headers, small screens). */
  markOnly?: boolean;
  href?: string;
  className?: string;
}) {
  const scale = size / NATIVE_HEIGHT;
  const px = (value: number) => `${value * scale}px`;
  const font = 'var(--font-nunito), Nunito, ui-sans-serif, system-ui, sans-serif';

  return (
    <Link
      href={href}
      aria-label="WikiDecks home"
      className={cn('inline-flex items-center', className)}
      style={{ gap: px(14) }}
    >
      <span
        aria-hidden
        className="relative inline-flex shrink-0 items-center justify-center"
        style={{
          width: px(42),
          height: px(56),
          borderRadius: px(9),
          backgroundColor: BRAND,
          color: INK,
          fontFamily: font,
          fontWeight: 900,
          fontSize: px(26),
          lineHeight: 1,
        }}
      >
        <span
          className="pointer-events-none absolute"
          style={{
            inset: px(3),
            borderRadius: px(6),
            border: `${px(2)} solid rgba(11,42,31,.25)`,
          }}
        />
        W
      </span>
      {markOnly ? null : (
        <span
          aria-hidden
          className="whitespace-nowrap text-white"
          style={{
            fontFamily: font,
            fontWeight: 900,
            fontSize: px(30),
            letterSpacing: px(-0.5),
            lineHeight: 1,
          }}
        >
          Wiki<span style={{ color: BRAND }}>Decks</span>
        </span>
      )}
    </Link>
  );
}
