# Card scoring and reference mechanics audit

Research started 12 October and resumed 13 October 2026. This report distinguishes source-confirmed WikiDecks behavior, visible WikiMasters behavior, public client constants, and mathematical reconstruction. The latest formula implementation is recorded in the 17 October update at the end of this document; the earlier sections preserve the original audit.

## What WikiDecks currently computes

`src/lib/scoring.ts` is the pure scoring implementation. `src/lib/wikipedia.ts` passes article byte length, reference count, category count, main-namespace link count and trailing-30-day pageviews into `computeCardStats`.

For nonnegative finite article length `B`:

```text
ATK = round(clamp(20 + 60 × (log10(max(1, B)) − 3), 10, 999))
```

This is a smooth logarithmic length curve: every tenfold increase in article length adds 60 ATK. Invalid/nonfinite inputs fall back to the minimum. Examples: 2,000 bytes → 38; 10,000 → 80; 100,000 → 140; 400,000 → 176. Rarity does not multiply ATK. The upper cap of 999 is a defensive bound, not a value normal Wikipedia articles approach; a one-million-byte article scores 200.

For editorial proxies, define `n(x,a,b) = clamp((x−a)/(b−a), 0, 1)` after sanitizing invalid counts to zero:

```text
Q = 0.50 × n(referenceCount, 5, 500)
  + 0.25 × n(categoryCount, 2, 60)
  + 0.25 × n(internalLinkCount, 10, 1400)
DEF = round(5 + 245 × Q)
```

DEF therefore spans 5–250. The source's opening comment that every formula is logarithmic is stale: DEF deliberately uses linear, clamped normalized ranges. These are proxies for sourcing and article integration, not a validated measure of factual accuracy. Counting `<ref>` occurrences also counts reused citations; categories and links can reflect topic/editorial conventions as much as quality.

Rarity is determined separately in `src/lib/cards/rarity.ts`:

| Monthly views   | WikiDecks rarity            |
| --------------- | --------------------------- |
| 0–999           | Common                      |
| 1,000–9,999     | Uncommon (`PC` storage key) |
| 10,000–49,999   | Rare                        |
| 50,000–149,999  | Super Rare                  |
| 150,000–499,999 | Ultra Rare                  |
| 500,000+        | Legendary                   |

The source documents that these cutoffs were calibrated for English Wikipedia and an initial notable-article sample. That rationale is present in source; this audit has not independently reproduced the original sampling experiment. A notable-article seed pool is not representative of every English Wikipedia article.

Collection sorting power is `round(ATK) + round(DEF) + rarityBonus`, with bonuses 0, 10, 25, 50, 90, 150. Power is not the tactical damage formula: tactical damage now uses the attacking card's ATK multiplied by the fraction of missed questions, and starting HP is the deck's summed DEF. Legacy bot duels additionally use a 20% ATK boost and ten direct points per correct answer, so changing the stat scale would change their relative balance.

## WikiMasters evidence boundary

Authenticated UI was inspected in a temporary background browser tab through `/pulls` and `/global-collection`. This was read-only: no pack opened, no wishlist modified, no player contacted and no purchase made. REA tools were unavailable in this session. Public script URLs came from the page's supported asset inventory; 19 observed bundles were downloaded without authentication cookies into ignored `.cache/wikimasters-scoring-audit/` and read as text, never executed. That cache is local evidence, not project source for shipping.

| Observation                                  | Evidence                                                                                                                                                                                                                      |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WM-SCORE-01: published rarity ladder         | `/pulls` help: monthly thresholds C<50, PC≥50, R≥250, SR≥1,000, UR≥5,000, L≥20,000.                                                                                                                                           |
| WM-SCORE-02: rarity constants                | Public chunk `0.vqtut9-t0ep.js`, SHA-256 `78fbc52a786cf64f9c07e37501ca14edeba39580ac9318e7d4d4fc689350f331`, contains multipliers C=.25, PC=.4, R=.6, SR=.75, UR=.9, L=1.                                                     |
| WM-SCORE-03: values are displayed from data  | Public chunk `0cskc9-pskhjr.js`, SHA-256 `65f3bc8c9c458f1a6d4bda7b21b268eb5d74000c923269218d8d9a94366cc986`, renders ATK/DEF and `q_score` from card data. It does not reveal the stat generation formula.                    |
| WM-SCORE-04: direct card-detail observations | `.xxx`: L, ATK6864, DEF3391, Q16.49, views27276. `5G`: L, ATK10000, DEF8765, Q80.28, views139965. `-30-`: C, ATK1793, DEF2500, Q9.92, views15. `.com`: R, ATK5049, DEF3158, Q14.65, views549.                                 |
| WM-SCORE-05: independent teammate UI sample  | `1984 (roman)`: L, ATK9778, DEF7468, Q61.48, views24189. This sample came from the root agent's current reference inspection.                                                                                                 |
| WM-SCORE-06: public article sizes            | French Wikipedia Action API `action=query&prop=info` returned `.xxx`=2703 bytes, `1984 (roman)`=77430, `5G`=138005, `-30-`=3860, `.com`=16129. The non-sensitive measurements are cached locally as `wikipedia-lengths.json`. |

Public sources: [WikiMasters pack page](https://www.wiki-masters.com/pulls), [reference catalog](https://www.wiki-masters.com/global-collection), [observed rarity-config chunk](https://www.wiki-masters.com/_next/static/chunks/0.vqtut9-t0ep.js?dpl=dpl_vjqyNSVyHXi7C8PCXY5aFuFLZftq), [observed card-detail chunk](https://www.wiki-masters.com/_next/static/chunks/0cskc9-pskhjr.js?dpl=dpl_vjqyNSVyHXi7C8PCXY5aFuFLZftq), [French Wikipedia article info query](<https://fr.wikipedia.org/w/api.php?action=query&prop=info&titles=.xxx%7C1984_(roman)%7C5G%7C-30-%7C.com&format=json>).

The bounded static search covered `q_score`, quality names, `Math.pow`, logarithms, numeric caps, attack/defense names and multiplier usage in those 19 observed bundles. It found display code and rarity constants, not stat-generation functions. That is not proof that no such function exists in another unloaded artifact or on the server. Old local WikiMasters notes also exist, but they are not substituted for current raw evidence here.

## Empirically reconstructed ATK curve

The following candidate matches **all five** independent observations exactly using current public article byte lengths and the shipped rarity constants:

```text
candidate ATK = round(min(10000, 2000 × log10(articleBytes)) × rarityMultiplier)
```

| Article      |   Bytes | Rarity multiplier | Observed ATK | Candidate ATK |
| ------------ | ------: | ----------------: | -----------: | ------------: |
| -30-         |   3,860 |               .25 |        1,793 |         1,793 |
| .com         |  16,129 |               .60 |        5,049 |         5,049 |
| .xxx         |   2,703 |              1.00 |        6,864 |         6,864 |
| 1984 (roman) |  77,430 |              1.00 |        9,778 |         9,778 |
| 5G           | 138,005 |              1.00 |       10,000 |        10,000 |

This is high-confidence empirical reconstruction, **not confirmed private server source**. The sample checks three rarity multipliers; constants for the other three are present in the client but not independently sampled here. Behavior below one byte, minimum stat rules, malformed inputs, the exact order of intermediate rounding and historical revision refresh policy remain unknown. Article lengths can change after a card is cached; the exact match here is evidence for this sample/window, not a permanent equivalence guarantee.

## Empirically reconstructed DEF curve

The visible quality scores and defenses fit this candidate within one printed point across all five samples:

```text
candidate DEF ≈ 10000 × (Q-Score / 100)^0.6
```

| Article      | Displayed Q | Observed DEF | Candidate rounded DEF |
| ------------ | ----------: | -----------: | --------------------: |
| -30-         |        9.92 |        2,500 |                 2,500 |
| .com         |       14.65 |        3,158 |                 3,159 |
| .xxx         |       16.49 |        3,391 |                 3,391 |
| 1984 (roman) |       61.48 |        7,468 |                 7,469 |
| 5G           |       80.28 |        8,765 |                 8,765 |

The one-point differences prevent asserting the precise rounding rule. The server could use unrounded quality, floor/round at a different stage or another nearly identical curve. Common and Rare examples fit the same DEF curve as Legendary: the sample supports rarity scaling ATK without scaling DEF. That relationship lets a well-sourced Common serve as a useful defender.

**The Q-Score generation formula remains unknown.** The UI's label does not establish how it is calculated or even that it represents quiz difficulty. An older local note calls it quiz difficulty; current evidence is insufficient for that interpretation, while the close relationship with DEF makes it especially unsafe to repeat as fact. Do not invent a reference Q-Score formula from five displayed values.

## Assessment and recommendations

The existing WikiDecks formulas are mathematically sound as bounded, monotone game-stat mappings. Logarithmic length is appropriate for heavy-tailed article sizes; the weighted, clamped quality blend is easy to explain and test. There is no mathematical requirement that stats run to 10,000. However, this model is a different design from the reference: WikiDecks rarity adds collection power but does not scale ATK, and its ATK/DEF ranges and quality transformation differ substantially.

For the user's intended reference-like game, the reconstructed ATK curve is a defensible starting design because it matches measured behavior across Common, Rare and Legendary. Its capped base length contribution means articles at 100,000 bytes saturate; rarity then gives ceilings of 2,500/4,000/6,000/7,500/9,000/10,000. The concave DEF candidate boosts middling quality and retains defensive usefulness across rarity. These are observed/inferred design properties, not a license to replace persisted stats silently.

Recommended sequence:

1. Keep current stored stats consistent until a versioned balance change is prepared. Record a stat formula version and raw metric/revision timestamp so refreshes can be reproduced and audited.
2. If adopting the reference scale, use the empirically supported ATK curve and a documented WikiDecks quality heuristic; explicitly label that DEF is inspired by the reference until its Q generation is established. Applying a 0.6 exponent to the existing normalized quality would be a new WikiDecks choice, not recovered reference logic.
3. Simulate the whole English catalog and combat outcomes before migration: stat percentiles, saturation rates, rarity matchups, typical HP depletion over six attacks and bot-quiz direct-point impact. Recalibrate English traffic thresholds from representative article samples, not only famous seed titles.
4. Update all stored card stats together with power sorting, stat explanations, battle snapshots, economy assumptions and meaningful tests. Freeze auction/listing snapshots and active-match stats so rebalancing does not change already agreed transactions or attacks halfway through a match.
5. Show users a concise explanation: article length sets attack, article sourcing/integration sets defense, readership sets rarity. Avoid representing reference counts or category counts as a guarantee of factual accuracy.

Historical note: the initial research did not change stat code or stored data. The 17 October update below changes the implementation but does not re-stat a live database; this is not a production rebalance or load test.

## Implemented balance update — 2026-10-17

The latest reverse-engineering note, docs/wiki-masters-stats.md from the user's reference workspace, confirms ATK and its six rarity multipliers but does not identify WikiMasters' exact DEF function. The implementation therefore uses the recovered parts and makes the remaining balance choice explicit.

- ATK is round(min(10,000, round(868.5 × ln(articleBytes))) × rarityMultiplier). The 10,000 base cap applies to Common as well as the other tiers, yielding effective ceilings of 2,500 / 4,000 / 6,000 / 7,500 / 9,000 / 10,000.
- DEF remains independent of rarity and follows the concave quality curve, with a 2,000-point baseline: round(2,000 + 8,000 × (Q / 100)^0.6). The baseline keeps low-quality cards useful as deck health while quality still increases defense. This is a WikiDecks balance choice, not a claimed recovery of the private WikiMasters formula.
- English LiftWing GA+FA probabilities still supply Q. Missing or failed quality inference uses the existing Q=25 fallback, which now yields 5,482 DEF.
- STATS_VERSION is 3. Existing rows can be refreshed incrementally with npm run cards:restat; that command re-fetches same-revision article metrics and quality, and can resume because each updated row records version 3. Production data must be re-statted separately after an explicitly approved release.
