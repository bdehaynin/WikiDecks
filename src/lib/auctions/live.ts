/**
 * lib/auctions/live.ts
 * ---------------------------------------------------------------------------
 * Limits both ends of the live price stream agree on.
 */

/** Most lots one page follows at a time: a board of two "Load more" steps. */
export const MAX_LOTS_FOLLOWED = 120;

/** Bids sent with each change on an open lot. Fewer than this is the whole history. */
export const NEWEST_BIDS_SENT = 10;

/** The stream says it is alive this often, and counts as lost after two missed signs. */
export const STREAM_BEAT_MS = 10_000;
