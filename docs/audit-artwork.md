# Artwork provenance audit

Inspected October 13, 2026. The Dune card differs from Wikipedia by design in the current source, rather than through a failed thumbnail lookup.

`resolveCardImage()` chooses `Card.customImageUrl`, then the canonical-title override map, then the upstream Wikipedia thumbnail. `getWikiCardProfile()` persists known overrides during generation. Six titles have explicit map entries: Pokémon, Harry Potter, Star Wars, Dune (novel), Jurassic Park (film), and The Lord of the Rings. Other database custom images may exist; this source review is not an inventory of all Production rows.

## Dune

The configured file is [Dune cosplay at Fan Expo Denver 2026](https://commons.wikimedia.org/wiki/File:Dune_cosplay_at_Fan_Expo_Denver_2026.jpg), a sandworm-cosplay photograph. Its Commons page was opened and inspected directly in the browser after the web fetch service failed. It credits **SpiritedMichelle**, dates the photograph May 29, 2026, and declares **CC BY-SA 4.0**. The English [Dune article](<https://en.wikipedia.org/wiki/Dune_(novel)>) currently identifies its lead image as the first-edition book cover.

The source comment explains that these overrides were introduced as alternatives to non-free article lead images. This is the repository's chosen policy, not a finding that every Wikipedia thumbnail has identical reuse terms.

## Prepared attribution improvement

The inspector previously linked only to the article, obscuring the origin of replacement artwork. A local follow-up displays the configured artwork credit and file link when the displayed URL exactly matches that override. Dune now includes the verified creator and direct license link. It also notes the crop used for card display. A different custom database URL does not inherit that photo's attribution.

The other five entries' creators/licenses were not independently reverified in this continuation. Unknown custom database images still need stored creator/source/license metadata. Default Wikipedia images should eventually carry their own file-page provenance rather than relying only on an article link.

Tests are prepared for matching-source attribution and preventing attribution of a different custom image. Execution, formatting, commit and rendered acceptance remain pending while automatic approval review is unavailable due to the account usage limit.
