# Artwork provenance audit

Inspected October 13, 2026. The Dune card differs from Wikipedia by design in the current source, rather than through a failed thumbnail lookup.

`resolveCardImage()` chooses `Card.customImageUrl`, then the canonical-title override map, then the upstream Wikipedia thumbnail. `getWikiCardProfile()` persists known overrides during generation. Six titles have explicit map entries: Pokémon, Harry Potter, Star Wars, Dune (novel), Jurassic Park (film), and The Lord of the Rings. Other database custom images may exist; this source review is not an inventory of all Production rows.

## Dune

The configured file is [Dune cosplay at Fan Expo Denver 2026](https://commons.wikimedia.org/wiki/File:Dune_cosplay_at_Fan_Expo_Denver_2026.jpg), a sandworm-cosplay photograph. Its Commons page was opened and inspected directly in the browser after the web fetch service failed. It credits **SpiritedMichelle**, dates the photograph May 29, 2026, and declares **CC BY-SA 4.0**. The English [Dune article](<https://en.wikipedia.org/wiki/Dune_(novel)>) currently identifies its lead image as the first-edition book cover.

The source comment explains that these overrides were introduced as alternatives to non-free article lead images. This is the repository's chosen policy, not a finding that every Wikipedia thumbnail has identical reuse terms.

## Verified overrides and attribution

All six current Commons file pages were rechecked on October 13, 2026. The card detail inspector now shows each known creator, the license or public-domain-mark link, the Commons source link, and that the image was cropped for the card. Attribution only appears when the resolved image URL matches a curated override; an unrelated database custom URL does not inherit an override's credit.

| Article               | Creator              | Commons file page                                                                                                                         | File-page status                                                |
| --------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Pokémon               | Super Festivals      | [Pikachu cosplay](<https://commons.wikimedia.org/wiki/File:Cosplay_of_Pikachu_from_Pokemon_at_GalaxyCon_Richmond_2020_(49666784027).jpg>) | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/)       |
| Harry Potter          | GabboT               | [Harry Potter cosplay](https://commons.wikimedia.org/wiki/File:Harry_Potter_cosplay.jpg)                                                  | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/) |
| Star Wars             | Bob B. Brown         | [Darth Vader cosplay](https://commons.wikimedia.org/wiki/File:NYCC_2023_Cosplay_of_Darth_Vader.jpg)                                       | Public Domain Mark 1.0 (a mark, not a copyright license)        |
| Dune (novel)          | SpiritedMichelle     | [Sandworm cosplay](https://commons.wikimedia.org/wiki/File:Dune_cosplay_at_Fan_Expo_Denver_2026.jpg)                                      | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| Jurassic Park (film)  | Doug Kline           | [Jurassic Park cosplay](<https://commons.wikimedia.org/wiki/File:WonderCon_2012_-_Jurassic_Park_cosplay_(7019608889).jpg>)                | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/)       |
| The Lord of the Rings | Eden, Janine and Jim | [Gandalf cosplay](https://commons.wikimedia.org/wiki/File:Gandalf_Cosplay_at_the_2014_New_York_Comic_Con.jpg)                             | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/)       |

Unknown custom image URLs stored in the database still need a complete inventory and creator/source/license metadata. Default Wikipedia thumbnails should eventually link to their specific Commons file page instead of relying only on the article link. The source and credit tests pass; the remaining provenance gap is unknown database custom imagery, not these six entries.
