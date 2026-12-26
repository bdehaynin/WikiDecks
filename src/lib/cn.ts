/**
 * lib/cn.ts
 * Conditional class-name joining.
 *
 * `clsx` handles conditional/array/object syntax, `tailwind-merge` then
 * resolves conflicting Tailwind utilities so the *last* one wins (the
 * conventional CSS behaviour, which `clsx` alone does not give you).
 */

import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * tailwind-merge 3 knows Tailwind 4, where gradients are `bg-linear-to-*`. Without this it reads
 * Tailwind 3's `bg-gradient-to-*` as a colour and drops the background colour beside it.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'bg-image': [{ 'bg-gradient-to': ['t', 'tr', 'r', 'br', 'b', 'bl', 'l', 'tl'] }],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
