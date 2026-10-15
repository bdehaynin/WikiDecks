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

These CLI tools are operator-run scripts, not model calls. They consume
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

## Initial Vercel scheduling

The following records the initial implementation. The separate worker below
supersedes the daily Vercel schedule after its first successful GitHub run.

Production schedules `/api/cron/catalogue-enrich` once daily at 05:00 UTC through
Vercel Cron. This replaces the previous scheduled random-card growth call; the
authenticated manual growth endpoint remains available. Daily scheduling fits
the current Hobby plan and runs on Vercel even when the operator's computer is off.
The existing `CRON_SECRET` protects the endpoint; no new credentials or AI/model
calls are needed. Normal Vercel and Neon usage still applies.

The worker reads candidates directly from the verified browsing index, starting
with the highest rarity and descending indexed ATK. It skips already-screened
records and saves its tier/cursor in `catalogue_enrichment_state` in Neon. No local
SQLite export, local checkpoint file or fresh random-title feed is required.
Metadata and cursor advancement commit together. Missing/deleted articles advance
the cursor without creating a fake preview. A new source snapshot gets a separate
state row automatically.

Safety limits:

- At most **1,000 attempted articles per UTC day**, reserved before HTTP so failed
  or interrupted requests also count. The actual number completed can be lower.
- One direct PostgreSQL session advisory lock, shared with the bulk metadata CLI,
  prevents overlapping workers. The session closes in `finally`; a five-minute
  idle-session timeout releases locks left by a terminated function.
- One Wikimedia request at a time, at least one second between request starts,
  at most 120 HTTP attempts per tick, descriptive User-Agent and `maxlag=5`.
  `Retry-After`, rate limiting and maxlag backoff are respected. Cooldowns too long
  for the function are persisted instead of slept through. Errors preserve the
  unfinished cursor and cause a cooldown of at least an hour.
- 210-second worker deadline inside a 300-second function, with 30 seconds reserved
  before starting an HTTP request. Persistent state allows later ticks to resume.
- Pause before total physical size of all non-template databases plus a conservative
  batch reservation reaches **700 MiB**, below the verified **1 GiB branch quota**.
  Storage is checked before fetching and again before committing metadata. The
  manual metadata and card-growth tools use the same storage ceiling. This limits
  background growth; gameplay storage still needs monitoring as players join.
- Retry at most 100 incomplete artwork screenings per run, only after 24 hours.
  A screened article without usable source artwork is not repeatedly fetched.
  Existing valid artwork and sensitivity flags survive incomplete re-screening.

Set `CATALOGUE_ENRICHMENT_ENABLED=false` in Vercel Production to pause the worker.
The 700 MiB threshold is deliberately conservative and is changed in code only
after checking the account's actual storage allowance. No automatic plan upgrades
or paid infrastructure provisioning are performed. A storage-paused worker checks
again on later daily ticks and can resume when adequate headroom is available.

Vercel logs include a JSON summary with status, attempts, new rows, unavailable
articles, storage size and any cooldown. The durable state can also be inspected
read-only in Neon:

```sql
SELECT snapshot_id,status,processed,inserted,unavailable,daily_date,daily_attempted,
       retry_at,last_error,updated_at
FROM catalogue_enrichment_state;
```

The same implementation can be smoke-tested on isolated Preview:

```powershell
npx tsx scripts/run-catalogue-enrichment-tick.ts --target=preview --expected-host=VERIFIED_PREVIEW_HOST --max-articles=20 --seconds=90
```

Two consecutive Preview ticks on October 15, 2026 added 20 distinct previews
each. Read-back confirmed 40 processed/new records, quota usage 40 and a persisted
Ultra Rare cursor. Tests cover quota/cooldown persistence, lock exclusion, atomic
checkpointing, failure rollback, time/HTTP budgets and storage growth during HTTP.

Policy references: [Vercel Cron management](https://vercel.com/docs/cron-jobs/manage-cron-jobs),
[Wikimedia API etiquette](https://www.mediawiki.org/wiki/API:Etiquette),
[Wikimedia rate limits](https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits).

## Separate scheduled worker: 10,000 attempts per day

`.github/workflows/catalogue-enrichment.yml` runs on a standard GitHub-hosted
Ubuntu runner daily at **07:17 UTC**. Scheduling is best-effort and may be delayed.
The website stays on Vercel Hobby. The Vercel catalog-enrichment cron entry has
been removed after the successful GitHub smoke test; auction and guild jobs remain.

The worker uses `scripts/run-catalogue-worker.ts` and the same verified source
index, durable cursor, advisory lock, atomic metadata commits and sensitivity
screening as the original job. The database constraint and code limit allow at
most **10,000 attempted articles per UTC day** across all callers. Attempts are
reserved before HTTP, including failures; completed entries can be fewer. The
quota resets correctly even if a long job crosses UTC midnight. No AI calls are
made and no operator computer needs to remain online.

Only the available runtime and request _count_ are expanded: at most 55 minutes
and 3,600 HTTP attempts in the standalone process, within a 60-minute Actions job.
Request starts are still at least one second apart and remain serial. `maxlag`,
Retry-After, short exponential backoff and the **700 MiB storage pause** remain.
Cooldowns exceeding one minute are persisted and yield the run instead of holding
a runner asleep. Database heartbeats before HTTP keep the session lock alive;
losing that connection stops further Wikimedia requests. Orphaned sessions still
expire after five idle minutes. Storage is checked before fetching and committing.

The worker has its own SQL-created `wikidecks_catalogue_worker` role, with at most
two database connections. It can SELECT the verified source/browse index and
SELECT/INSERT/UPDATE only catalog previews and enrichment state. It cannot read
users, update ownership or balances, change index activation, create tables or
inherit Neon's administrator privileges. The migration creates it with NOLOGIN;
its password is provisioned separately. Startup rejects owner credentials and
unexpectedly broad worker privileges. No website Stripe/auth/owner credentials
belong in GitHub.

Two encrypted repository secrets supply the restricted pooled/direct URLs:
`CATALOGUE_WORKER_DATABASE_URL` and `CATALOGUE_WORKER_DATABASE_URL_UNPOOLED`.
Secrets are exposed only to the enrichment step, after dependency installation
and Prisma client generation. The workflow uses pinned official action commits,
a read-only GitHub token, no saved checkout credentials, no PR/push triggers,
main-only execution, and concurrency control. It produces logs and a job summary,
without uploaded artifacts or dependency caches.

Set repository variable **`CATALOGUE_WORKER_ENABLED=false`** or disable the workflow
to pause future runs. To stop an active run, cancel it in Actions; its last
committed cursor is retained. Vercel's environment kill switch applies only to
the retained manual Vercel endpoint, not to this separate process.

The hard daily scheduled timeout accounts for at most 1,860 runner minutes in a
31-day month, before any additional manual runs or other account workflows.
GitHub's base allowance is 2,000 standard-runner minutes for private repositories.
No billing plan or spending budget is changed automatically. Runtime/HTTP limits,
GitHub availability, Wikimedia backoff and storage can reduce daily throughput.
The storage ceiling remains 700 MiB until the Neon allowance is actually upgraded
and the threshold is explicitly reviewed; it never automatically purchases capacity.

The role and quota migration was tested on Preview, and the worker added 20 real
previews using restricted credentials. The hosted smoke test on October 15, 2026
completed successfully with `max_articles=100`: 100 new previews, including 68 with
images. [Run evidence](https://github.com/bdehaynin/WikiDecks/actions/runs/38764097720).

References: [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions),
[Actions secrets](https://docs.github.com/en/rest/actions/secrets),
[Neon roles](https://neon.com/docs/manage/roles).
