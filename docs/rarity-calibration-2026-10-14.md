# English Wikipedia rarity calibration — 14 October 2026

## Updated population goal

The user's subsequent direction is to aim for a Legendary library comparable
to WikiMasters' approximately 1,700 French cards, accounting for the larger
English encyclopedia. This supersedes the initial 250K comparison as the
balancing goal: 770 candidates in September is still too small.

The index calibration target is **0.06% of eligible articles**. The supplied
reference screenshot has 1,667 Legendaries among 2,778,970 cards, approximately
that proportion. Applied to the measured 7,252,840 English source articles it
gives about **4,352**; the actual eligible denominator will exclude unsuitable
articles. Treat roughly **4,000–5,000** as the design scale, not an exact quota
or a measured current Legendary count.

`src/lib/cards/rarity-calibration.ts` implements this offline population policy.
It requires a complete eligible 30-day histogram, checks total coverage, chooses
the closest attainable pageview cutoff without splitting tied articles, and
does not promote zero-traffic articles to fill a target. Its six tests plus the
existing 18 rarity tests pass. This module does not dynamically change runtime
rarity, mutate owned cards or change published pack odds.

The final view cutoff remains unmeasured. In particular, lowering Legendary
below the current 150K Ultra Rare floor requires recalibrating the adjacent
bands together to preserve strictly ordered, nonempty tiers. Do not simply
overwrite the Legendary constant and accidentally skip Ultra Rare.

The bulk population audit script `scripts/audit-pageview-dump.py` can measure
candidate histograms and high-rank cutoffs beyond the top-1,000 API cap. Its
initial bounded stream is an audit, not the complete eligible source index:
it has not joined page/disambiguation metadata or verified a full-file checksum.
Only `completeEnglishSection: true` results can be interpreted as whole-English
traffic candidate populations. Partial reports remain in ignored
`.cache/catalogue-index/` and must not be published as full catalog counts.

Previous audit and proposal follow as historical evidence.

This audit is read-only. No rarity thresholds, database records, pack odds or
existing card stats were changed.

## Current policy

The six tiers are Common, Uncommon (database enum `PC`), Rare, Super Rare,
Ultra Rare and Legendary. The single source of truth is
`src/lib/cards/rarity.ts`: minimum 30-day human pageviews of 0, 1,000, 10,000,
50,000, 150,000 and 500,000 respectively. Access is `all-access`, agent is
`user`; redirect traffic is not independently added to canonical article traffic.

These are WikiDecks design settings calibrated to an iconic English seed pool.
They are not conclusively recovered WikiMasters constants. Section 5 of
`WIKIMASTERS_STATS_FORMULA.md` explicitly says that rarity cut points are unproven.

## Evidence

`npx tsx scripts/audit-rarity.ts 2026-10-13` queried three complete calendar
months of Wikimedia's top-1,000 lists and 20 selected articles for the same
30 complete UTC days, **14 September–13 October 2026**. The selected articles
illustrate recognizable topics; they are not a population sample.

| Article         | Human views, 30 days | Current rarity |
| --------------- | -------------------: | -------------- |
| ChatGPT         |            1,709,500 | Legendary      |
| United States   |            1,505,550 | Legendary      |
| Donald Trump    |            1,008,970 | Legendary      |
| World War II    |              620,684 | Legendary      |
| Taylor Swift    |              599,191 | Legendary      |
| Cat             |              373,406 | Ultra Rare     |
| Canada          |              336,253 | Ultra Rare     |
| Albert Einstein |              294,123 | Ultra Rare     |
| Black hole      |              209,161 | Ultra Rare     |
| Isaac Newton    |              169,890 | Ultra Rare     |
| Pokémon         |              114,662 | Super Rare     |
| Dune (novel)    |               81,937 | Super Rare     |

| Completed month | Candidates ≥500K | Candidates ≥250K |
| --------------- | ---------------: | ---------------: |
| July 2026       |              352 |     At least 987 |
| August 2026     |              219 |              827 |
| September 2026  |              229 |              770 |

These top-list counts exclude Main Page and obvious non-article namespace
prefixes. They are **candidates**, not fully eligibility-verified cards: no
disambiguation/size checks were performed on the top list. Every ≥500K count
is fully covered by the returned top-1,000 window; July's ≥250K count is
censored because its last returned entry still exceeds that threshold.
July and August have 31 days; September has 30. Do not present these calendar
months as identical rolling-30-day snapshots or as permanent populations.

`npx tsx scripts/audit-rarity-random.ts 2026-10-13` independently requested 200
random nonredirect main-namespace pages. Excluding disambiguation pages,
articles below 500 bytes and disallowed titles left **193** candidates.
All 193 pageview requests succeeded; no failed requests were classified as Common.

| Current rarity                      | Random sample count | Sample share |
| ----------------------------------- | ------------------: | -----------: |
| Common                              |                 172 |        89.1% |
| Uncommon                            |                  17 |         8.8% |
| Rare                                |                   4 |         2.1% |
| Super Rare / Ultra Rare / Legendary |                   0 |  0% observed |

A sample this small cannot estimate the rarest populations: zero observed
does not mean zero such articles exist. It indicates that the old iconic
seed sample should not determine encyclopedia-wide balancing.

Raw reproducible results:

- `docs/rarity-audit-2026-10-13.json`
- `docs/rarity-random-sample-2026-10-13.json`

Sources:

- [Wikimedia Analytics API](https://doc.wikimedia.org/generated-data-platform/aqs/analytics-api/reference/page-views.html)
- [July top list](https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/2026/07/all-days)
- [August top list](https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/2026/08/all-days)
- [September top list](https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/2026/09/all-days)

## Completed Preview calibration (supersedes the provisional recommendation below)

The resumable importer completed the October 1 eligibility dump and September 1–30
human traffic snapshot: **6,801,873 eligible articles**, **74,678,982 English traffic
records**. All twelve per-article API checks matched exactly. The full distribution
gives **224 Legendary articles at 500,000 views**, confirming that the old threshold
was too restrictive for the intended population.

The following policy is now active in **Neon `vercel-preview` only**:

| Tier       | Minimum 30-day views | Indexed articles |
| ---------- | -------------------: | ---------------: |
| Legendary  |              100,000 |            4,235 |
| Ultra Rare |               24,000 |           29,121 |
| Super Rare |                4,600 |          162,870 |
| Rare       |                1,100 |          439,101 |
| Uncommon   |                  200 |        1,261,004 |
| Common     |                    0 |        4,905,542 |

Legendary is 0.0623% of the eligible source population, close to the reference
proportion. Thresholds use the complete histogram, not the seeded card sample.
The compressed index is 120.6 MiB in 1,664 chunks; total Preview database size after
publication is 156,639,232 bytes (149.4 MiB). All 2,246 stored Preview cards were
recalibrated atomically, preserving DEF, ownership and currency balances. Three
titles absent from the pinned eligibility snapshot were checked through the live API.
Pack draw counters, dense stock slots and collection-set rarity totals passed checks.
First/middle/last source ranks and one hydrated article per tier passed read-back
verification.

Production schema, data, thresholds, settings and deployments were not changed.
The code is now deployed to a Ready [Preview](https://wiki-decks-b9l6mxwyc-wiki-decks.vercel.app) through the
approved Vercel CLI sign-in. The connector still lacks project access. The hosted
source-statistics API returned 6,801,873 eligible articles and 4,235 Legendaries.
The landing page loaded through the signed-in browser. Authenticated catalog and
pack-opening acceptance remain for manual testing; no user session was forged.

See [import operations](catalogue-source-index.md) and the public reproducibility
report in `catalogue-index-calibration-2026-10-14.json`. Raw files and checkpoints
remain ignored under `.cache/catalogue-index/2026-09-20261001` for recovery.

The same calibrated index was subsequently published to Production after explicit
authorization. The Production snapshot contains 6,801,873 eligible articles and
4,235 Legendaries, with thresholds C 0, UC 200, R 1,100, SR 4,600, UR 24,000 and
L 100,000. All 346 existing Production card records were recalibrated. Production
runtime activation is guarded in Vercel and takes effect with the pending Production
deployment; see [publication details](catalogue-source-index.md).

## Earlier provisional recommendation and index requirements

500K is reachable and defensible for an extremely small Legendary library.
For greater topic variety, compare **250K** as a provisional alternative in
the index calibration report; it admitted 770–827 candidates in August and
September rather than 219–229. Albert Einstein, Canada and Cat would cross
into Legendary for the measured 30-day window.

Do not migrate existing cards merely from this audit. First compute the full
eligible index under both threshold policies. Lower-tier cut points also
need that full distribution; the 193-page sample only provides an early check.
Keep thresholds versioned and apply the same policy to counts, sampling and
card generation. An index snapshot must include its traffic window,
eligibility version, rarity-policy version and completeness status.

Build the source index independently of the final balancing decision:

1. Import page IDs, titles, namespaces, redirect flags and lengths from a
   pinned, checksum-verified English Wikipedia page dump; join page properties
   to exclude disambiguation pages. Stage locally outside the application DB.
2. Stream complete daily human-traffic dumps for a fixed 30-day UTC window,
   verifying access/agent dimensions and cross-checking against the per-article
   API. Normalize titles/IDs consistently; do not treat missing download files
   as zero traffic or accidentally combine bot and human rows.
3. Keep raw window totals and generate separate rarity histograms under the
   current policy and alternatives. Never relabel partial source coverage as
   the complete catalogue, or derive Common by subtracting from site statistics.
4. Publish only a validated, complete snapshot; retain the previous snapshot
   until the replacement is ready. Keep snapshot counts independent of
   dynamically hydrated `Card` rows and existing player-owned copies.
5. Add sampling against the index only after completeness and hydration tests
   pass. Published pack rarity odds are a separate probability policy: lowering
   a cutoff expands eligible topics without inherently increasing Legendary
   pull odds. Existing fallback behavior must still be checked for sparse themes.

Bulk downloads are substantial. Inspect source sizes, disk space and restore/
resume behavior before starting the full import; benchmark a bounded partition
before estimating a completion time or provisioning paid infrastructure.
