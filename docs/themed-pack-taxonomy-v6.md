# Themed pack taxonomy v6

The eight permanent packs still cost 50 WikiCoins for five cards. Both themed
and Standard boosters can materialize eligible articles that have never been
stored as playable cards. This change improves the themed classifications and
the time spent materializing a five-card source batch.

## Classification

The source is the same 2026-10-01 English Wikipedia snapshot as v3. Rules use
Wikipedia category labels and category links, never article-title overrides.

1. Stop graph traversal through maintenance and biography metadata categories.
2. Recognize direct subject and entity categories, such as diseases, actors,
   rivers, sports competitions, fictional works, and biological families.
   These have distance zero and take precedence over loose graph paths.
3. For other categories, use the nearest domain roots in the category graph.
4. At the nearest distance, count distinct normalized categories supporting
   each theme. Keep themes with at least half the strongest theme's support.
   This retains supported overlaps while removing weak incidental ties.

The root lists are in `src/data/themed-pack-roots.en.json`; ordered category
recognition rules are in `src/data/themed-pack-category-rules.en.json`. Rule
order keeps a film about medicine in Arts and fictional schools in Arts.
Geography labels require geographic context: Rivers State politicians do not
become river cards. Biological families and tabletop role-playing games have
explicit subject recognition. Direct category rules classify conscription as
History & Society, aldehydes as Science & Technology, and anatomical
preservation as Health. Architect categories map to Built World and Arts.
Crime, conviction, and execution categories map to History & Society so an
offender's state does not place the article in Places & Travel.

The reproducible audit includes full-catalogue coverage, 30 eligible control
articles, and 40 deterministic samples per theme with category evidence. The
verifier asserts expected memberships for 22 controls, including Respiratory
failure, Torii, Hogwarts, Ronnie Schell, Conscription in Switzerland,
Glutaraldehyde, and Jeremy Vargas Sagastegui. Miskatonic
University is absent from this eligible snapshot and is not a real-card
control. These checks improve classification; they are not a manual semantic
review of all 6.8 million articles. Wikipedia's category graph can still
produce ambiguous assignments.

## Opening safeguards and speed

The endpoint checks the requested theme and the active taxonomy version on
each resolved card before granting it. Redirects cannot grant the same card
twice. Cached cards from an obsolete taxonomy refresh their assignment before
this check; live category changes can cause a source candidate to be rejected
and replaced.

Missing articles hydrate as a batch, reusing verified snapshot pageview totals
only when the canonical page ID matches. Redirects to another page ID use the
normal traffic lookup. Wikipedia request starts remain spaced by at least
120 ms, with a maximum of four concurrent requests. A shared 20-second
hydration budget bounds upstream work across replacement batches. A timeout
fails before the coin debit and asks the player to retry.

This budget covers hydration, not the entire HTTP request or reveal animation.
Database operations, cold starts, and artwork loading can add time.

## Reproduce and load

Build with `scripts/build-themed-pack-category-map.py`, supplying the snapshot,
dump date, category output, source-rank output, graph cache, and audit output.
The graph cache stores only source data and is checked against the source
snapshot and dump files. A partial graph build is never published as complete.

Run `python scripts/verify-themed-pack-audit.py <audit.json>` before importing.
The verifier and loader compare fingerprints of the exact rules and builder,
allowing only Git's LF/CRLF normalization. The loader requires `--audit-file`
for v4 and newer, matches the source snapshot, and checks imported pack totals before
activating the taxonomy.

The audited v6 pack pool counts are:

| Pack | Eligible articles |
| --- | ---: |
| Nature & Environment | 725,123 |
| Science & Technology | 435,680 |
| History & Society | 1,409,794 |
| Health, Education & Sport | 1,592,637 |
| Places & Travel | 1,188,527 |
| Built World & Transport | 614,958 |
| Arts & Entertainment | 1,546,101 |
| Food & Everyday Culture | 301,885 |

The eight pools contain 7,814,705 memberships, including intentional overlap
for 828,877 articles. Their union covers 6,798,859 of 6,801,873 eligible
articles (99.96%). The remaining 2,986 category-linked articles have no usable
theme path, and 28 have no category links; all remain in Standard.

Apply migration `20261019010000_topic_evidence_theme_memberships` to the target
Preview branch. Import v6 as a separate version using explicit `--host`,
`--file`, `--article-file`, `--audit-file`, and `--version v6`. Do not use
`--replace-active-version` or an in-transaction full card backfill. The old
version can remain available until the new import commits atomically.

After activation, analyze the category lookup and refresh existing card
assignments in bounded batches. The versioned database assignment function prevents
older Preview deployments from replacing its implementation. No cards,
ownerships, purchases, or source catalogue articles are removed.

Production release and Production data changes require separate authorization.
