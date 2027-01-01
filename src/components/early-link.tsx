'use client';

/**
 * components/early-link.tsx
 * ---------------------------------------------------------------------------
 * A link whose page is fetched when the pointer, a finger or the keyboard
 * reaches it, still before the click. By default Next.js fetches the page of
 * every link on screen, and most of those are never opened: each one is a paid
 * request, plus the files of that page.
 *
 * The page is fetched whole, so the click asks for nothing more. Use it for
 * pages that read their data in the browser, as all the sections do. That data
 * is asked for with the click (`askOnTap`).
 */

import Link from 'next/link';
import { useState, type ComponentProps } from 'react';

import { askOnTap } from '@/lib/ask-on-tap';

/** What to spread on a `Link`. */
export function useEarly() {
  const [reached, setReached] = useState<readonly string[]>([]);
  return (href: string) => {
    const reach = () => setReached((was) => (was.includes(href) ? was : [...was, href]));
    return {
      prefetch: reached.includes(href),
      onPointerEnter: reach,
      onFocus: reach,
      onNavigate: () => askOnTap(href),
    };
  };
}

export function EarlyLink({ href, ...rest }: ComponentProps<typeof Link> & { href: string }) {
  const early = useEarly();
  return <Link href={href} {...rest} {...early(href)} />;
}
