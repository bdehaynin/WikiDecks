/**
 * components/pack-stage-size.ts
 * ---------------------------------------------------------------------------
 * Heights the pack page shares between what it shows and the room it keeps.
 *
 * The page's background panel must not change size while a pack is picked,
 * opened and revealed (owner, 2026-12-28), so `app/pack/page.tsx` always keeps
 * room for the carousel and the rows under it, even when they are not there.
 * Plain strings in their own file: a Server Component cannot read a constant
 * out of a Client Component's module.
 */

/** The carousel's track. */
export const PACK_TRACK_HEIGHT =
  'h-[22rem] tall:!h-[33rem] short:!h-[13rem] sm:h-[25rem] lg:h-[27rem]';

/** The rows under it: the pack counter with its countdown, or "Opening…" in its place. */
export const PACK_ACTIONS_MIN_HEIGHT = 'min-h-16';

/**
 * The one line under the pack while a new player's other packs are still to come. It sits in the
 * free strip at the foot of the track, so it adds no height; a short window has no such strip.
 */
export const PACK_LINE_HEIGHT = '-mb-1 -mt-6 h-5 short:my-0';
