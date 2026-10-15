# Full catalog browsing and bulk enrichment

The source index and fully created cards are different records. The catalog can
browse the complete eligible snapshot without generating millions of `Card` rows.
An indexed entry has verified title, page ID, source-window pageviews, rarity and
ATK. DEF and Q-score require quality inference and are never invented for these
entries. Owned cards, auctions, crafting and pack transactions retain their current
fully hydrated `Card` records.

## Stage 1: immutable browsing pages

`scripts/catalogue_index/browse.py` derives two ordered page sets from the verified
local SQLite index: normalized title and ATK. Each page contains at most 1,024
articles; derived sort keys are stored only as page boundaries, not repeated in
every record. UTF-8 hex keys and a terminator before page ID preserve ordering
across SQLite, PostgreSQL's C collation and JavaScript, including title prefixes.

`/api/catalog/index` provides rarity filters, rarest-first browsing, name and ATK
sorting, and **title-prefix** search. It uses opaque cursors bound to snapshot and
filters. It fetches at most two browse pages per selected rarity, rather than
scanning compressed source data or using large SQL offsets. Prefix counts aggregate
whole interior pages and decode at most two boundary pages per rarity. Search with
ATK sorting is deliberately rejected; the client switches to name order. DEF sorting
and the wishlist remain available in the Created cards view.

Existing hydrated cards overlay the source entries when they match the active
snapshot. Guests can inspect the title/rarity and open Wikipedia without causing
database writes. Signed-in inspection uses the existing discovery resolver and
card-details modal. Unknown DEF is shown as an em dash.

The browse snapshot is activated only after checksums, all twelve sort/rarity
groups, chunk continuity and complete counts pass. The publisher resumes existing
identical chunks, refuses immutable conflicts, and checks database headroom. Old
or unavailable browse schemas leave the existing catalog available.

```powershell
$env:PYTHONPATH='scripts'
python -m catalogue_index.browse .cache/catalogue-index/2026-09-20261001
npx prisma migrate deploy
npx tsx scripts/publish-catalogue-browse.ts --target=preview --expected-host=VERIFIED_DIRECT_HOST --directory=.cache/catalogue-index/2026-09-20261001
npx tsx scripts/verify-catalogue-browse.ts --expected-host=VERIFIED_DIRECT_HOST
```

Use independently verified endpoints and environment branch guards. Credentials
belong only in ignored environment files. The historical Production-activation
migration also changes `catalogue_index_state.branch_key`: after applying it for
the first time to Preview, verify and restore Preview's marker before publishing.
Never repair it by pointing Preview at Production.

### Stage 1 Preview verification, 2026-10-15

- Snapshot: `f5853495421d9dacd2dd7e37d542e1a9`.
- Coverage: 6,801,873 eligible articles, 13,292 browsing pages in two orders.
- Compressed payloads: 265,983,065 bytes, about 254 MiB.
- Source manifest digest: `e3fb4c9f71b47bb3688be293e7678bc597ec5a293242957f77ec516a5c3be46d`.
- Verified all rarity counts, both name directions, both ATK directions, accented
  title-prefix search, empty results, stale-filter rejection and 1,200 distinct
  entries across a page boundary. Local read-only checks took about 0.1–0.7 seconds
  each, including a second page where available; this is not a concurrent load test.
- Publication and read-only verification reports are in the ignored `.cache/` tree.

## Stage 2: batched public metadata

`enrichment_candidates.py` exports deterministic candidates from the same verified
SQLite snapshot. It prioritizes the most viewed articles within each rarity, with
coverage across all six tiers. The first launch batch requests 25,000 titles,
including all 4,235 indexed Legendaries. These are lightweight public previews,
not owned copies and not new fully hydrated `Card` rows.

`enrich-catalogue.ts` fetches twenty page IDs per Wikimedia request, including
short descriptions, lead extracts, free lead thumbnails and article categories.
It screens the actual Commons file categories before retaining an image and reuses
the shared sensitivity rules and artwork denylist. Unscreened artwork is omitted.
Deleted, missing and newly disambiguated pages are skipped. This metadata never
invents DEF or Q-score; full details still use the existing discovery pipeline.

The client makes one request at a time, honors `Retry-After` and API `maxlag`, and
retries transient errors. The default minimum request gap is one second; the
measured launch run uses 500 ms. A database advisory lock prevents simultaneous
jobs for the same branch/snapshot. Checkpoints are scoped to artifact hash,
endpoint, branch and snapshot. Re-running the same command resumes safely; a crash
after database commit can replay a batch without duplicating records. Exhausted
upstream backoff is persisted. `--retry-artwork` revisits incomplete screening.

```powershell
$env:PYTHONPATH='scripts'
python -m catalogue_index.enrichment_candidates .cache/catalogue-index/2026-09-20261001 --target 25000
npx tsx scripts/enrich-catalogue.ts --manifest=.cache/catalogue-index/2026-09-20261001/enrichment-25000.json --target=preview --expected-host=VERIFIED_PREVIEW_HOST --minutes=60
npx tsx scripts/verify-catalogue-previews.ts --expected-host=VERIFIED_PREVIEW_HOST
```

After the batch finishes, `publish-catalogue-previews.ts --mode=export` exports
only public article metadata from Preview. It uses a repeatable-read snapshot,
validates image URLs, and writes a checksum manifest. Publishing to Production
validates every row, ordered unique IDs, counts, source snapshot and available
storage before writing. The transfer is atomic and idempotent. No player records,
ownership, sessions, Stripe data or credentials are included, and Production does
not repeat Wikimedia requests.

```powershell
npx tsx scripts/publish-catalogue-previews.ts --mode=export --target=preview --expected-host=VERIFIED_PREVIEW_HOST --directory=.cache/catalogue-metadata-release
# Load a separately approved, ignored Production Neon environment file first.
npx tsx scripts/publish-catalogue-previews.ts --mode=publish --target=production --expected-host=VERIFIED_PRODUCTION_HOST --directory=.cache/catalogue-metadata-release
npx tsx scripts/verify-catalogue-previews.ts --production --expected-host=VERIFIED_PRODUCTION_HOST
```

These are operator-run scripts, not passive jobs or model calls. They consume
Wikimedia requests and normal database storage/compute, with no AI API tokens.
Keep the source exports and checkpoints to resume later. Do not schedule
unbounded parallel enrichment or automatically expand batches past storage limits.

### Hosted validation

Stage 2 Preview: https://wiki-decks-cpqzikrin-wiki-decks.vercel.app/catalog.
Its build is Ready and isolated from Production. Browser checks verified full
counts, enriched summaries/artwork, guest inspection, Dune prefix search (203
results), and no horizontal overflow at 390px and 1440px viewport widths. The
signed-in discovery path is covered separately by a component test. Production's
browse publication passed the same read-only checks, including 1,200 distinct
entries across a chunk boundary. Database verification and metadata publication
reports are saved in the ignored `.cache/` directory; keep them with the source
artifacts for operational handoff.
