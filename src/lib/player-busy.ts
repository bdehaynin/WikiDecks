/**
 * lib/player-busy.ts
 * ---------------------------------------------------------------------------
 * Whether an offer (notifications, installing the app) would interrupt the player.
 */

/**
 * Never over another window, the first-visit guide, a pack being revealed or a
 * battle. The offer that follows a pack waits for the Packs page, so it doesn't
 * land on whatever the player went on to.
 */
export function playerIsBusy(afterPack: boolean): boolean {
  const path = window.location.pathname;
  return (
    path.startsWith('/battle/') ||
    (afterPack && path !== '/pack') ||
    document.querySelector(
      '[role="dialog"], [data-first-visit-guide], [data-packs-unlocked], [data-pack-reveal]',
    ) !== null
  );
}
