import { answerLost } from './api-client';
import type { PackOpening } from './packs';

const STORAGE_PREFIX = 'wikidecks:pending-pack-opening:';

/**
 * How long an unfinished reveal stays resumable. The cards are granted when
 * the pack opens, so an older reveal is only a leftover screen: drop it
 * rather than replay a day-old pack.
 */
export const PENDING_PACK_OPENING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface PendingPackOpening {
  opening: PackOpening;
  activeIndex: number;
  revealStarted: boolean;
  /** When the opening was first saved (epoch ms). */
  savedAt: number;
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
    const savedAt = pending.savedAt;
    const age =
      typeof savedAt === 'number' && Number.isFinite(savedAt) ? Date.now() - savedAt : NaN;
    // Entries saved before savedAt existed have no age: treat them as stale.
    if (!(age >= 0 && age <= PENDING_PACK_OPENING_MAX_AGE_MS)) {
      storage.removeItem(storageKey(userId));
      return null;
    }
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
      savedAt: savedAt as number,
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
  writePending(userId, { opening, activeIndex: 0, revealStarted: false, savedAt: Date.now() });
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

/** Keep a star given or taken during the reveal, so a resumed reveal shows it. */
export function updatePendingFavorite(
  userId: string | null | undefined,
  seed: string,
  userCardId: string,
  isFavorite: boolean,
): void {
  const pending = readPendingPackOpening(userId);
  if (!pending || pending.opening.seed !== seed) return;
  const cards = pending.opening.cards.map((card) =>
    card.userCardId === userCardId ? { ...card, isFavorite } : card,
  );
  writePending(userId, { ...pending, opening: { ...pending.opening, cards } });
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

const REQUEST_KEY = 'wikidecks:pack-request';
/** Longer ago than this, a newer card in the collection proves nothing about that pack. */
const REQUEST_MAX_AGE_MS = 2 * 60_000;

/**
 * Remembers in this tab that a pack is on its way, until its answer arrives. A
 * page reloaded in between never sees the cards, though the pack may be spent.
 */
export async function trackPackRequest<T>(run: () => Promise<T>): Promise<T> {
  try {
    if (navigator.onLine !== false) window.sessionStorage.setItem(REQUEST_KEY, String(Date.now()));
  } catch {
    // Only the notice after a reload is lost.
  }
  try {
    const answer = await run();
    takeInterruptedPackRequest();
    return answer;
  } catch (cause) {
    // Reloading cancels the request, which ends up here as a lost answer.
    // A page still here a moment later was not reloaded, and shows the error itself.
    if (answerLost(cause)) setTimeout(takeInterruptedPackRequest, 3_000);
    else takeInterruptedPackRequest();
    throw cause;
  }
}

/** When the pack request cut off by a reload was sent, once; otherwise null. */
export function takeInterruptedPackRequest(): number | null {
  try {
    const sentAt = Number(window.sessionStorage.getItem(REQUEST_KEY));
    window.sessionStorage.removeItem(REQUEST_KEY);
    return Date.now() - sentAt < REQUEST_MAX_AGE_MS ? sentAt : null;
  } catch {
    return null;
  }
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
