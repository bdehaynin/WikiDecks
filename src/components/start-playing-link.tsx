'use client';

import { PackageOpen } from 'lucide-react';

import { GUEST_PACK_PATH } from '@/lib/guest-pack';

import { EarlyLink } from './early-link';

/** Straight to a pack, before any account: a form is a lot to ask of someone who only saw a card. */
export function StartPlayingLink() {
  return (
    <div className="flex w-full max-w-xs flex-col items-center gap-2 sm:w-auto">
      <EarlyLink
        className="btn-primary w-full px-6 py-3 text-base sm:w-auto"
        href={GUEST_PACK_PATH}
      >
        <PackageOpen className="h-5 w-5" aria-hidden />
        Open your first pack
      </EarlyLink>
      <p className="text-sm text-ink-muted">No account needed.</p>
    </div>
  );
}
