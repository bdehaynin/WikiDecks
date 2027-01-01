# Themed pack taxonomy v1

> The eight packs below left the shop in December 2026: the only themed packs on sale are the
> weekly ones (`src/lib/packs/rotation.ts`), which don't use this taxonomy. Cards still get their
> memberships from the category lookup. The per-article rank tables are gone; see
> [The rank archive](#the-rank-archive).

## Goal

Offer eight overlapping themed boosters that cover essentially the complete
categorized English Wikipedia catalogue used by WikiMasters. A card may belong
to more than one pack when its Wikipedia category paths make it equally
relevant to multiple themes. The standard booster remains the fallback for
articles with no usable path into the themed taxonomy.

This is a versioned assignment system, not a list of exact category-name
filters. The existing `categoryKeys && theme.categories` query cannot provide
catalogue-wide coverage because it only matches categories attached directly
to an article.

## Candidate pack names and measured pools

Counts below come from the local English Wikipedia 2026-10-01 category dump
and the matching eligible-article index (6,801,873 articles). Each article is
assigned to every pack whose root category is at the article's minimum
category-graph distance. A stable primary pack is chosen from those equally
near packs; the other equally-near packs are secondary memberships.

| Pack                      | Root category families                                                                                                     | Assigned cards |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------: |
| Nature & Environment      | Animals, Plants, Fungi, Geology                                                                                            |        753,912 |
| Science & Technology      | Astronomy, Space exploration, Science, Physics, Chemistry, Biology, Mathematics, Computer science, Technology, Engineering |        699,168 |
| History & Society         | History, Archaeology, Ancient history, Wars, Empires, Politics, Law, Society, Religion, Economics                          |      1,912,938 |
| Health, Education & Sport | Health, Education, Sports, Games, Sports competitions                                                                      |      1,548,260 |
| Places & Travel           | Geography, Countries, Cities, Travel                                                                                       |      1,935,732 |
| Built World & Transport   | Architecture, Buildings and structures, Transport                                                                          |        714,127 |
| Arts & Entertainment      | Art, Music, Film, Television, Literature, Theatre, Video games, Popular culture                                            |      1,531,370 |
| Food & Everyday Culture   | Food and drink, Cuisine, Culture, Fashion, Languages                                                                       |        561,328 |

The union is 6,801,314 articles with a path into at least one selected theme
(99.9918% of the indexed catalogue). Another 531 articles have category links
but no path into these eight theme roots; the remaining 28 have no category
links in the source snapshot. These 559 cards stay eligible for the standard
booster and have no themed-pack membership. The 531 no-path cards are mostly
in maintenance and redirect categories. There were 1,979,129 articles tied
between two or more equally-near packs. The per-pack counts therefore overlap;
they must not be summed to estimate unique catalogue coverage.

Each measured pool is below two million. The sizes are not equal, but the
largest is about 3.4 times the smallest, a substantial improvement over a
single generic People bucket. These are snapshot estimates, not a live count
of the production database.

## Assignment rule

1. Resolve every article's direct categories to category IDs.
2. For each configured pack root, calculate shortest-path distance through
   the category-to-parent-category graph.
3. For each article, take the shortest distance across all its direct
   categories and all pack roots.
4. Store every pack tied at that minimum as a membership. Select one of those
   tied packs as the primary membership by lexicographic pack slug. This
   deterministic tie-break is stable within this taxonomy version. Themed
   pack openings draw each card only from its primary pack (since 15 December
   2026). Drawing from every tied membership let people reach Nature &
   Environment through people categories, so 46% of the Nature cards in
   production had another primary pack.
5. Leave articles with no path into the selected theme roots without themed
   memberships. They remain eligible through the standard booster, which
   draws from the full catalogue.

The roots are category families, not hard exclusion rules. For example, a
card about a building can be in Places & Travel and/or Built World & Transport
depending on its category paths. Torii gates should be classified from their
article categories and category parents, so the outcome is auditable rather
than inferred from a title substring.

## How this materializes in the app

- Add a versioned pack catalogue containing each stable slug, display name,
  blurb, root categories, and tie-break priority.
- Add derived card fields for `primaryThemedPackKey`, `themedPackKeys`, and
  `themeAssignmentVersion`; index `themedPackKeys` for pack-pool sampling.
- Load the generated category-distance lookup into a versioned database table.
  Backfill existing cards in batches by combining lookup rows for each card's
  `categoryKeys` and applying the assignment rule above.
- Recompute a card's memberships whenever its article categories change.
  Keep the lookup version attached to the resulting assignment so a taxonomy
  refresh can safely rebuild all memberships.
- Change standard boosters to sample each rolled rarity from the full source
  index and materialize only the selected articles before granting them.
- Report themed coverage, per-pack pool size, primary-assignment size,
  overlap, no-path cards, and categoryless cards for every taxonomy version.

## Source and limitations

The audit used the local snapshot at
`.cache/catalogue-index/2026-09-20261001`, not a live Wikimedia API request or
the production database. Wikimedia's category graph is highly connected:
each root family reaches roughly 2.1–2.3 million category nodes when all
subcategories are traversed. For that reason, unrestricted descendant
membership makes almost every pack nearly catalogue-wide. The shortest-path
rule is the measured alternative.

The reproducible generator is
`scripts/build-themed-pack-category-map.py`. It emits one compact row per
direct category key with that category's minimum root distance and all tied
nearest pack slugs, plus a compressed per-article rank file for pack sampling.
The October snapshot export contains 1,881,073 category rows; the loader
normalizes and merges these to 1,881,068 lookup keys (about 18 MB compressed).
Its per-article rank file contains 9,656,835 overlapping pack memberships
(about 49 MB compressed). Combining each article's category rows by minimum
distance reproduces the assignment rule without storing all eight distances
for every category.

## Loading taxonomy v1

After applying the Prisma migration, load the compact lookup generated from
the matching snapshot:

```sh
npm run cards:themed-taxonomy -- --host <direct-endpoint-host> --file .cache/themed-pack-taxonomy-v1-compact.tsv.gz --version v1
```

The loader requires both `DATABASE_URL` credentials and an explicit direct
endpoint host, so the target branch is visible in the command. It imports the
category lookup, activates the taxonomy, and recomputes existing card
memberships in batches.

## The rank archive

Opening one of the eight packs drew an article by rank: for each pack and
rarity, a dense list of ranks into the source index. The two rank tables held
16.5 million rows (3.1 GB). `themed_pack_rank_archive` keeps the same numbers as
arrays of up to 10,000 ranks: element n of `sourceRanks` belongs to rank
`firstRank` + n - 1 (Postgres arrays start at 1). `scope` is `all` for every
membership, or `primary` for only the articles whose primary pack it is. The
ranks fit the source-index snapshot named in `snapshotId` and no other.

To get a table back, first recreate it as in the migration
`20261215090000_themed_pack_primary_ranks` (`20261018140000_themed_pack_taxonomy`
for every membership), then:

```sql
INSERT INTO "themed_pack_primary_source_articles"
SELECT "version", "snapshotId", "packSlug", "rarity",
  "firstRank" + item.position - 1, item."sourceRank"
FROM "themed_pack_rank_archive",
  unnest("sourceRanks") WITH ORDINALITY AS item("sourceRank", position)
WHERE "scope" = 'primary';
```

The opening code that used them is in the history of
`src/app/api/packs/open-themed/route.ts`, up to 1 January 2027.
