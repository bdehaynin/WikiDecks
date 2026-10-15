# WikiDecks visual redesign proposals

Prepared on `codex/visual-redesign`, 12 October 2026.

## Product direction

An English Wikipedia card collecting game for curious English-speaking audiences. Keep the delight of discovering real subjects, the readable rarity/ATK/DEF system, and the simple five-card pack ritual. Give the interface a clear hierarchy: discover, collect, then participate in the market and community.

## Reference observations

Inspected the authenticated WikiMasters pack, collection, and marketplace screens. The original uses dark surfaces, mint navigation, a persistent desktop sidebar, bottom navigation at narrower widths, and brightly textured rarity cards. Pack opening is the dominant action; the collection and market rely on search, sorting, and rarity filters.

Carry forward the obvious pack action, persistent access to core destinations, and recognizable card anatomy. Use calmer surfaces, more breathing room, clearer English labels, and less competing decoration. Rarity should have a text label plus a small accent, with stronger foil treatment reserved for exceptional cards and reveal moments.

## Atlas — recommended

**Character:** a modern illustrated encyclopedia meets a collecting club.

- Warm ivory, forest green, subtle stone dividers. Dark appearance uses charcoal green with pale sage accents.
- DM Serif Display for expressive headlines; DM Sans for interface labels and body text.
- Horizontal desktop navigation, a split discovery hero, and a fan of collectible cards. On phones, stack the hero and retain an accessible navigation row.
- Cards use generous artwork, clean paper frames, a readable title, discreet rarity, and aligned stats.
- Pack reveal uses a short, deliberate card turn. Collection and market share a quiet grid with search and filters above it.
- Best fit for an elegant, broadly approachable English identity. Watch serif headline length on smaller screens.

## Orbit

**Character:** a polished discovery game with a restrained celestial identity.

- Ink/navy in dark appearance, cool porcelain in light appearance, violet as the accent.
- Space Grotesk, compact navigation rail, central pack stage with fine orbital lines.
- Cleaner geometric cards and limited foil/glow on rare discoveries.
- Packs feel like the main event. Collection and market use the same structured panels and readable card grid.
- Best fit for players who want a contemporary game atmosphere. Maintain contrast and avoid expanding the accent into every surface.

## Cabinet

**Character:** an archive of interesting things, collected over time.

- Parchment, dark brown text, terracotta accents; warm charcoal in dark appearance.
- Serif display type, small cataloguing labels, restrained square corners, and an index sidebar.
- A sealed envelope replaces the conventional floating booster pack. Cards feel like museum catalogue objects.
- Collection can offer an optional compact catalogue view, while the market resembles a clearly organized auction catalogue.
- Best fit for thoughtful collectors and a distinctive knowledge brand. Keep practical labels large enough and avoid decorative metadata overload.

## Playground

**Character:** friendly, tactile, energetic, and easy to explore.

- Cream, charcoal, coral, and muted citrus; warmer dark surfaces for dark appearance.
- DM Sans with bold Space Grotesk headlines, pill navigation, generous rounded corners.
- An asymmetric discovery layout, playful card tilt, simple shapes, and light humour in supporting copy.
- Collection and market remain clean grids. Reserve playful movement for discovery and success feedback.
- Best fit for casual players and a welcoming first visit. Keep decorative shapes away from actions and longer reading passages.

## Shared implementation requirements

- Preserve the existing product rules, authentication, routes, and server operations.
- Establish surface, typography, spacing, radius, and semantic rarity tokens before replacing individual screens.
- Cover packs, collection/card detail, marketplace/auctions, duels, crafting, trades, social screens, profile, and onboarding with the selected language.
- Full keyboard operation, visible focus, minimum 44px touch targets, reduced motion, descriptive text alongside rarity colors, and verified text contrast in both appearances.
- Use real Wikipedia photography in production. The proposals use original CSS illustrations to compare composition without depending on external images.
- The preview includes local pack reveal, collection navigation, and search. Its balances, card counts, art, and statistics are illustrative. It does not call production services.

## Suggested next step

Choose one visual language, then apply it first to the app shell, pack opening, card component, and collection. Use those screens to settle the design tokens before extending it to the rest of the product.
