import type { PackOpening } from './packs';

const STORAGE_PREFIX = 'wikidecks:pending-pack-opening:';

export interface PendingPackOpening {
  opening: PackOpening;
  activeIndex: number;
  revealStarted: boolean;
}

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(userId)}`;
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Read one player's unfinished opening. Invalid or stale data is ignored. */
export function readPendingPackOpening(
  userId: string | null | undefined,
): PendingPackOpening | null {
  if (!userId) return null;
  const storage = getStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(storageKey(userId));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    const pending = value as Partial<PendingPackOpening>;
    const opening = pending.opening;
    if (
      !opening ||
      typeof opening !== 'object' ||
      typeof opening.seed !== 'string' ||
      !Array.isArray(opening.cards) ||
      opening.cards.length === 0 ||
      !opening.pack ||
      typeof opening.pack.id !== 'string'
    ) {
      return null;
    }

    const activeIndex = Number.isInteger(pending.activeIndex)
      ? Math.max(0, Math.min(pending.activeIndex as number, opening.cards.length - 1))
      : 0;

    return {
      opening: opening as PackOpening,
      activeIndex,
      revealStarted: pending.revealStarted === true,
    };
  } catch {
    return null;
  }
}

/** Save a server-confirmed opening before its reveal component mounts. */
export function beginPendingPackOpening(
  userId: string | null | undefined,
  opening: PackOpening,
): void {
  writePending(userId, { opening, activeIndex: 0, revealStarted: false });
}

/** Persist the reveal position synchronously when a player steps a card. */
export function updatePendingPackOpening(
  userId: string | null | undefined,
  seed: string,
  progress: Pick<PendingPackOpening, 'activeIndex' | 'revealStarted'>,
): void {
  if (!userId) return;
  const pending = readPendingPackOpening(userId);
  if (!pending || pending.opening.seed !== seed) return;
  writePending(userId, { ...pending, ...progress });
}

/** Clear only the opening being completed, so an older tab cannot erase a newer one. */
export function finishPendingPackOpening(userId: string | null | undefined, seed: string): void {
  if (!userId) return;
  const storage = getStorage();
  if (!storage) return;
  try {
    const pending = readPendingPackOpening(userId);
    if (pending?.opening.seed === seed) storage.removeItem(storageKey(userId));
  } catch {
    // Storage is an enhancement; finishing the reveal must still work.
  }
}

/** Return the carousel entry that owns the unfinished opening. */
export function pendingPackStageId(opening: PackOpening): string {
  if (opening.pack.id === 'free-booster') return 'free';
  if (opening.pack.id.startsWith('themed:')) {
    return `theme:${opening.pack.id.slice('themed:'.length)}`;
  }
  return `pack:${opening.pack.id}`;
}

function writePending(userId: string | null | undefined, pending: PendingPackOpening): void {
  if (!userId) return;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(storageKey(userId), JSON.stringify(pending));
  } catch {
    // Storage can be disabled or full; the current in-memory opening remains usable.
  }
}
