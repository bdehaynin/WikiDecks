/**
 * lib/brand.ts
 * ---------------------------------------------------------------------------
 * The WikiDex brand in one place.
 *
 * Every user-facing product name renders from these constants (layout
 * metadata, header, PRO surfaces, API error hints), so a future rename is a
 * one-file change and tests can assert the brand instead of grepping the
 * UI. Code identifiers (routes, env vars, CSS tokens, DB values) are
 * deliberately *not* branded — renaming those would break clients,
 * deployments and saved data for zero user benefit.
 */

export const APP_NAME = 'WikiDex';

export const PRO_NAME = 'WikiDex PRO';

/** Article source retained from the original game. */
export const APP_SUBTITLE = 'English';

export const APP_TAGLINE =
  'A collectible trading card game generated from English Wikipedia. Rarity comes from real pageviews, ATK from article length, DEF from sourcing.';

export const APP_SHORT_TAGLINE =
  'Collect, trade and battle with cards made from Wikipedia articles.';
