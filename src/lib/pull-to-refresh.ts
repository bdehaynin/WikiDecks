/**
 * lib/pull-to-refresh.ts
 * ---------------------------------------------------------------------------
 * The numbers behind the pull-to-refresh card (`components/pull-to-refresh`).
 *
 * The finger travel is damped so the card never runs away from the top bar,
 * and the card turns from its back to its face as the pull reaches the
 * point where letting go reloads the page.
 */

/** Damped pull (px) at which letting go reloads the page. */
export const PULL_THRESHOLD = 72;

/** The damped pull never goes past this, however far the finger travels. */
export const MAX_PULL = 128;

/** Where the card rests (damped px) while the page reloads. */
export const REST_PULL = 60;

/** sessionStorage key that tells the reloaded page to land the card. */
export const LANDING_KEY = 'wikidecks:pull-refresh';

/** The landing only plays if the new page is up within this many ms. */
export const LANDING_WINDOW_MS = 8000;

/**
 * Damped pull for a raw finger travel. Grows almost 1:1 at first, then
 * eases off towards MAX_PULL, the rubber-band feel of a native pull.
 */
export function pullDistance(fingerTravel: number): number {
  if (!(fingerTravel > 0)) return 0;
  return MAX_PULL * (1 - Math.exp(-fingerTravel / (MAX_PULL * 1.3)));
}

/** 0 at rest, 1 once the pull reaches the threshold. */
export function pullProgress(distance: number): number {
  if (!(distance > 0)) return 0;
  return Math.min(1, distance / PULL_THRESHOLD);
}

/** Whether letting go now reloads the page. */
export function isArmed(distance: number): boolean {
  return distance >= PULL_THRESHOLD;
}

/**
 * The card's turn in degrees: 0 shows its back, 180 its face. It shows its
 * face exactly when the pull is armed, so the flip is the "let go" cue.
 */
export function cardTurn(distance: number): number {
  return pullProgress(distance) * 180;
}

/** A small tilt that straightens out as the card turns over. */
export function cardTilt(distance: number): number {
  return (1 - pullProgress(distance)) * -14;
}

/** Whether a reload stamped at `stamp` is recent enough to land the card. */
export function isFreshLanding(stamp: number, now: number): boolean {
  if (!Number.isFinite(stamp)) return false;
  const age = now - stamp;
  return age >= 0 && age < LANDING_WINDOW_MS;
}
