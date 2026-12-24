'use client';

import { surviveTranslation } from '@/lib/translated-page';

// At load, not in an effect: a translator can run as soon as the page is interactive.
if (typeof window !== 'undefined') surviveTranslation();

/** Keeps the site working while the browser translates it (see `lib/translated-page.ts`). */
export function TranslationGuard() {
  return null;
}
