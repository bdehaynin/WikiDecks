# Themed pack taxonomy v2

Version 2 keeps the eight overlapping packs and changes which direct article
categories can determine membership. It adds Zoos, Zoology and Wildlife
conservation to Nature & Environment, and ignores Wikipedia maintenance labels
and biography birth/death year categories when choosing the nearest theme.
Those cross-cutting labels could tie an article to an unrelated pack even
when its topical categories pointed somewhere else.

## Measured pools

Counts use the English Wikipedia snapshot from 2026-10-01 and 6,801,873
eligible articles. Memberships overlap where equally near category paths
reach multiple packs.

| Pack                      |     Cards |
| ------------------------- | --------: |
| Nature & Environment      |   670,945 |
| Science & Technology      |   641,622 |
| History & Society         | 1,799,894 |
| Health, Education & Sport | 1,546,081 |
| Places & Travel           | 1,939,085 |
| Built World & Transport   |   713,595 |
| Arts & Entertainment      | 1,481,188 |
| Food & Everyday Culture   |   560,276 |

The packs cover 6,799,615 unique articles (99.9668%). Another 2,230 articles
have category links but no usable path after metadata categories are ignored;
28 articles have no category links. All remain available in the standard
booster. There are 1,893,406 articles assigned to multiple packs.

Every pool remains below the soft ceiling of two million. The largest pool is
about 3.5 times the smallest.

## Assignment changes

The generator still measures shortest paths through the category graph and
assigns every pack tied at an article's nearest distance. It skips categories
used only for maintenance or metadata, including IUCN status labels, stub and
short-description labels, template tracking categories, and birth/death year
categories. The direct biological, geographic, historical and other topical
categories on those articles still determine their memberships.

Nature & Environment now also starts from Zoos, Zoology and Wildlife
conservation, so zoological facilities and related articles have a direct
path into the Nature pack.

The reproducible generator is `scripts/build-themed-pack-category-map.py`.
Generate the category map and article rank file from the matching snapshot,
then load both together with `scripts/load-themed-pack-taxonomy.ts` under a
new taxonomy version. The loader stores source ranks in compact 8,192-rank
chunks, activates that version, and refreshes existing cards lazily as those
cards are next created or updated. Pass `--backfill-existing-cards` only when
an immediate full refresh is needed.

The Preview Neon project has a 3 GB storage limit, so it cannot retain both
the v1 and v2 source-rank indexes at once. For that branch only, the loader
supports `--replace-active-version v1`; it checks that v1 is the only loaded
version, clears the old taxonomy rows, then imports and activates v2. Keep
the local v1 files if a rollback is needed. Do not use this option on
Production without a separate release approval.
