/**
 * lib/cn.ts
 * Conditional class-name joining.
 *
 * `clsx` handles conditional/array/object syntax, `tailwind-merge` then
 * resolves conflicting Tailwind utilities so the *last* one wins (the
 * conventional CSS behaviour, which `clsx` alone does not give you).
 */

import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
