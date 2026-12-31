/**
 * lib/player-away.ts
 * ---------------------------------------------------------------------------
 * Tells a page left open and forgotten from one somebody is reading.
 *
 * A forgotten page on a second screen kept asking for news day and night, and
 * one such page is enough to keep the database running, which is paid by the
 * hour. After a long while without any sign of the player, the page goes
 * quiet, and it catches up the moment they come back.
 */

/** No touch, key, scroll or mouse movement for this long: nobody is there. */
export const AWAY_AFTER_MS = 20 * 60_000;
/** Sent when the player gives a sign again after being away. */
export const PLAYER_BACK_EVENT = 'wikidecks:player-back';

const SIGNS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove', 'focus'] as const;

let signAt = 0;

function onSign() {
  const wasAway = playerIsAway();
  signAt = Date.now();
  if (wasAway) window.dispatchEvent(new Event(PLAYER_BACK_EVENT));
}

function onShown() {
  if (!document.hidden) onSign();
}

/** Starts listening; asking twice changes nothing. */
export function watchPlayer(): void {
  if (signAt) return;
  signAt = Date.now();
  for (const sign of SIGNS) window.addEventListener(sign, onSign, { passive: true });
  document.addEventListener('visibilitychange', onShown);
}

export function playerIsAway(): boolean {
  return signAt > 0 && Date.now() - signAt > AWAY_AFTER_MS;
}
