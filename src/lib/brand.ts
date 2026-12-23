/**
 * lib/brand.ts
 * ---------------------------------------------------------------------------
 * The WikiDecks brand in one place.
 *
 * Every user-facing product name renders from these constants (layout
 * metadata, header, PRO surfaces, API error hints), so a future rename is a
 * one-file change and tests can assert the brand instead of grepping the
 * UI. Code identifiers (routes, env vars, CSS tokens, DB values) are
 * deliberately *not* branded - renaming those would break clients,
 * deployments and saved data for zero user benefit.
 */

export const APP_NAME = 'WikiDecks';

export const PRO_NAME = 'WikiDecks PRO';

export const APP_TAGLINE =
  'Collect Wikipedia articles as trading cards. The more an article is read, the rarer its card. Longer articles attack harder, better ones defend better.';

export const APP_SHORT_TAGLINE =
  'Collect, trade and battle with cards made from Wikipedia articles.';
