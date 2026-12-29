/**
 * lib/pack-unlock.ts
 * ---------------------------------------------------------------------------
 * A new player only sees the Standard Booster. The themed, monthly and PRO
 * packs join the carousel after their first few packs, so the first visit is
 * one obvious pack and not a choice between six.
 *
 * Pure module - no I/O. `users.packsOpened` counts every pack of every kind,
 * in the transaction that grants its cards. Accounts older than the counter
 * were started at the threshold, so nothing was ever hidden from them.
 */

/** Packs a new player opens before the other packs appear. */
export const PACKS_TO_UNLOCK = 3;

/** Spread into the `data` of the user update that pays for a pack. */
export const COUNT_OPENED_PACK = { packsOpened: { increment: 1 } } as const;

/**
 * Packs still to open before the others appear; 0 once they are all on show.
 * Anyone who has ever had PRO sees everything, also after it has ended:
 * packs that were on show are never hidden again.
 */
export function packsUntilUnlock(player: {
  packsOpened: number;
  subscriptionTier: string | null;
  subscriptionExpiresAt: Date | null;
}): number {
  if (player.subscriptionTier === 'PRO' || player.subscriptionExpiresAt !== null) return 0;
  return Math.max(0, PACKS_TO_UNLOCK - player.packsOpened);
}

/** What the pack page shows: `unlocked` is the visit during which the packs appeared. */
export type PackShelf =
  { kind: 'checking' } | { kind: 'locked'; left: number } | { kind: 'unlocked' } | { kind: 'open' };

/**
 * The shelf after an answer from the server: the packs left to open, or null
 * when it could not be read. Packs on show stay on show, so a failed read
 * followed by a good one never takes them away. `wasLocked` says this browser
 * showed the player a locked shelf before (the page may have been reloaded
 * during the last reveal).
 */
export function nextPackShelf(
  shelf: PackShelf,
  left: number | null,
  wasLocked: boolean,
): PackShelf {
  if (shelf.kind === 'open' || shelf.kind === 'unlocked') return shelf;
  if (left === null) return shelf.kind === 'locked' ? shelf : { kind: 'open' };
  if (left > 0) return { kind: 'locked', left };
  return { kind: shelf.kind === 'locked' || wasLocked ? 'unlocked' : 'open' };
}

export function packUnlockHint(left: number): string {
  return `Open ${left} more ${left === 1 ? 'pack' : 'packs'} to discover themed packs`;
}
