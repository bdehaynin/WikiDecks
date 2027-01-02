# Collection sets

Collection sets use the full active eligible English Wikipedia source index as
their universe, not the subset already minted into the playable `cards` table.
Every eligible article that matches a set counts toward its total, including
articles the enrichment worker has not processed yet. A player owns only the
members represented by cards in their collection, so unminted members remain
missing and cannot count toward completion or rewards.

Membership uses direct article categories, with no traversal of Wikipedia's
category tree or roll-up into parent topics. A battle can belong to a battle
set, while “Wars” contains articles directly about wars, not every battle. One
article may belong to several independent sets and counts once within each.

Only curated topical sets with at least 20 members in the complete source index
appear as sets.
Administrative categories (such as maintenance, date, and sourcing categories)
and identity-group categories are excluded. A set list should be curated for
engaging, respectful interests rather than exposing every raw Wikipedia label.
The target is about 200 sets across themes such as foods by country, cheese,
landmarks and world wonders, historical events and battles, wars at the right
level of detail, mythologies and pantheons, animals, nature, arts, and sports.
Identity labels and offensive themes should not be used as set names. Cards can
still appear in multiple relevant interest sets.

The base source index contains article IDs, titles, page views, and article
sizes. Its local importer can now download and checkpoint the English
Wikipedia `categorylinks` dump for articles in the same eligible snapshot:

```powershell
python scripts/import-catalogue-index.py --month 2026-09 --wiki-date 20261001 --stage categories
```

Run this after the eligibility stage has completed for that exact source
snapshot. It adds direct category memberships to the local SQLite staging
index and stores full-snapshot category counts for curation. For the pinned
2026-10-01 Wikipedia dump, the completed local index contains 6,801,873
eligible articles, 9,240,158 category link targets, and 88,787,450 direct
article/category memberships across 1,910,710 distinct category labels.
399,484 raw labels have at least 20 eligible articles, before filtering
maintenance or inappropriate themes. Examples confirmed by this snapshot
include 323 articles in `National dishes`, 219 in `World Heritage Sites in
Italy`, 116 in `Greek gods`, and 87 in `Roman gods`.

The current authored concepts live in `data/collection-set-concepts.en.json`:
158 unique set names across History, Geography, Food, Nature, Science, and
Culture. Their target sizes follow the requested progression (80 Medium, 56
Large, and 22 Apex). `data/collection-set-source-terms.en.json` defines the
category phrases used to find candidate articles, while
`data/collection-set-article-picks.en.json` records exact eligible article
titles for themes where Wikipedia categories alone do not provide a complete
roster. The generated version-6 snapshot contains 158 sets and 17,971 unique
set/article memberships; every set has at least 20 cards and no set exceeds its
authored target (maximum 1,000).

Membership starts from direct categories on the complete eligible article
catalog. When a theme yields more candidates than its target, the generator
prefers longer, more specific category matches, then higher article readership;
explicit article picks are retained. This makes actual set sizes playable while
still curating against the full catalog. `candidateCount` in the manifest
records the broader pool considered, and `memberCount` is the exact roster used
by the game. Run the generator with the pinned full-catalog category-link dump:

```powershell
python -m scripts.catalogue_index.curate_generated_sets --index .cache/catalogue-index/2026-09-20261001/index.sqlite --categorylinks .cache/catalogue-index/2026-09-20261001/enwiki-20261001-categorylinks.sql.gz --wiki-date 2026-10-01 --curation-version 8
```

Categories about fictional people, places or characters (any category whose
name contains "fictional" or "character") only feed the sets listed in
`CHARACTER_THEMED_SETS`. Before this rule, "Fictional physicists" put Lex
Luthor and Doctor Doom into Founders of Modern Physics.

Reviewed removals live in `data/collection-set-article-exclusions.en.json`, a
map from set title to article titles. The generator drops them on every run.
To apply a new removal to the committed snapshot without the category dump,
bump the version:

```powershell
python -m scripts.catalogue_index.apply_set_exclusions --curation-version 9 --allow-applied
```

It lists the titles that are not in the snapshot: they should all be removals of
an earlier version. A new title in that list is misspelled.

Version 7 applied the first exclusions (16 off-topic Founders of Modern
Physics members). Version 8 takes 590 more out of 44 sets: the band Oasis and its
records, the rapper Bushido, the Borderlands games, films set in a desert and
other namesakes that a category match let in.

`curate_sets.py` is retained as a compatibility command and delegates to this
full-catalog generator so future curation does not restore the old placeholder
sets. Changes increment `curationVersion` without changing the source Wikipedia
dump date. Publishing a new snapshot retains the prior snapshot and
switches the active pointer only after verification.
Use `--activate=false` to stage a revision before deploying its matching app
code; activate it after the deployment is ready.

The manifest and memberships are stored in `collection_set_snapshots`,
`collection_set_definitions`, and `collection_set_members`. The collection
APIs use the active full-source snapshot for the set total, and separately
show how many members have been materialized as playable cards. Unmaterialized
articles count as missing and cannot be wishlisted until playable. A set reward
can be claimed only when every source member has a playable card and the player
owns each one.

Publish a reviewed snapshot only to an explicitly verified database target:

```powershell
npm run sets:publish -- --target=preview --expected-host=<preview-direct-db-host> --directory=data
```

The publisher verifies the database target, artifact shape, counts, duplicate
memberships, and checksum before atomically switching the active snapshot.
Production requires `--target=production` and the separately verified
production database host.

Collection progress and rewards use unique card ownership. Extra copies do not
replace a missing card. The same card can count toward the completion of each
relevant set it belongs to.
