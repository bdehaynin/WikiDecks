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

The reviewed curation for this snapshot is stored in
`data/collection-sets.en.json`. Curation version 5 contains 150 sets selected from nine
interest families: food and drink, World Heritage, mythologies and pantheons,
wars and battles, Olympic sports, wildlife and nature, art and culture, history
and movements, and popular animals. `data/collection-set-members.en.jsonl`
contains the corresponding direct article memberships (109,585 set/article
memberships, with articles shared across relevant sets). Both files are
generated reproducibly with:

```powershell
python scripts/catalogue_index/curate_sets.py --index .cache/catalogue-index/2026-09-20261001/index.sqlite --wiki-date 20261001 --curation-version 5 --output data/collection-sets.en.json --members-output data/collection-set-members.en.jsonl --registry-output src/lib/categories/curated-sets.ts
```

The curated list has a 20-member minimum. The former 500-member cap was removed:
coherent themes must not disappear because they contain more than 500 cards.
A 100,000-member technical validation ceiling remains. The WWII and WWI battle
sets each combine every country's land, naval, air, and tank battle categories.
“Wars” combines all direct “Wars involving …” sources with an extra article-title
check excluding battle, campaign, siege, invasion, and other event pages.

“Cheeses” unions regional and cheese-type sources, including small categories.
It excludes list categories, list articles, and museums and does not conflate
cheeses with cheese-based dishes, sandwiches, or desserts. Geographic and
regional variants of birds, mammals, reptiles, butterflies, fish, mountains,
and rivers are combined into one subject set each. Whales of every era and type
form one set; dog, cat, and horse breed origin and subtype categories likewise
feed one set for each kind of breed. Music festivals are grouped together across
locations, years, and genres. Dinosaur genus and species articles are separate
sets: 1,404 genera and 43 species articles. A
genus is a taxonomic rank above species; for example, Tyrannosaurus is a genus
and Tyrannosaurus rex is a species. The 43 is the number of eligible articles
in the pinned source category, not a count of all scientifically known species.
Overlapping art-movement and musical-instrument sets are also merged. Country
cuisines and World Heritage sets remain distinct collecting interests.

Each pantheon combines the direct gods and goddesses categories for its
tradition, including source categories that are too small to form a separate
set. An article appearing in both sources counts once. The 11 pantheons
replace the former 20 deity sets; Celtic pantheon contains 46 unique articles.
Changes to curation increment `curationVersion` without changing the source
Wikipedia dump date. The publisher stores version 5 as `enwiki-20261001-v5`,
retains the prior snapshot, and switches the active pointer after verification.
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
