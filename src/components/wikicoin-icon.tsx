/**
 * components/wikicoin-icon.tsx
 * ---------------------------------------------------------------------------
 * The wikicoin glyph: a small stylized "w" in a circular badge using the
 * site accent gradient (same as the logo mark). Replaces the generic
 * lucide coin icons wherever a currency amount is shown.
 */

import { cn } from '@/lib/cn';

export function WikicoinIcon({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-violet-600 text-[10px] font-bold leading-none text-white',
        className,
      )}
    >
      w
    </span>
  );
}
