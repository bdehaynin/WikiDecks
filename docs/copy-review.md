# Website copy review — 13 October 2026

The earlier wording changes covered selected pages, rather than a complete copy review. This follow-up reviewed static screen copy across 77 component and page files, plus achievement and pack descriptions and relevant API feedback.

## Coverage

- Landing, registration, login, navigation, and search.
- Packs, opening sequences, odds, and crafting.
- Collection, sets, catalog, card details, tags, favorites, and wishlists.
- Auction listings, bids, history, refunds, and sale notifications.
- Profiles, showcase, friends, messages, and guilds.
- Bot duels, player challenges, group battles, and leaderboards.
- Achievements, settings, PRO, purchases, cosmetics, installation, and security checks.

## Changes

Use short, direct instructions and consistent action names. Use “Create a guild,” “Discard,” “Trade up,” “Wishlist,” and “WikiCoins” consistently. Remove technical implementation language and obsolete explanations from player-facing text.

Corrected the wishlist's heart instruction to refer to its star control, the French bid-history heading, crafting actions labelled as recycling, achievement descriptions referring to obsolete stat caps, and notification wording that confused a gross sale price with credited proceeds. Removed the landing page's unsupported contest promise. Pack odds now explain base rolls and the Standard Booster guarantee separately.

Simplified empty states, signed-out prompts, battle instructions, trade feedback, auction guidance, payment messages, and page metadata. Game thresholds, payouts, and other mechanics were not changed by this copy pass.

## Verification and limits

The production build, typecheck, lint, and automated tests verify the revised source and its existing flows. This is a source-wide editorial pass, not a claim that every possible error state was visited manually in a live browser. Wikipedia article text, player-created content, and external Stripe or browser interfaces are outside the app-copy scope.
