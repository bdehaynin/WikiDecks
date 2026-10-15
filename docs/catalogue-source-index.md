# Resumable English Wikipedia source index

This importer builds a lightweight index of English Wikipedia articles, not millions
of fully hydrated `Card` records. Article text, artwork, categories and DEF metrics
are still fetched when a card is created. Source rarity counts remain independent
of the number of minted cards. The importer stages locally and can publish only to
an explicitly verified Neon Preview or Production branch.

## Sources and eligibility

The initial snapshot uses the completed **2026-10-01 English Wikipedia SQL dumps**
(`page` and `page_props`) and **September 2026 human pageviews**. September is exactly
30 UTC days. Monthly pageview data aggregate desktop, mobile web and mobile app;
spiders and automated agents are excluded by choosing the `user` file.
This first version rejects 28-, 29- and 31-day calendar months before downloading;
supporting those as rolling 30-day windows requires daily source aggregation. Do
not relabel a 31-day monthly total as a 30-day rarity measurement.

Eligibility requires namespace zero, a nonredirect page, at least 500 bytes,
no `disambiguation` page property, and an allowed article title. Source eligibility
does not promise a lead illustration or replace the live hydration/sensitivity checks.
Articles absent from a successfully completed traffic section have zero recorded views.
A missing or truncated traffic source never produces a complete snapshot.

Sources are pinned by URL, date, byte length and HTTP validators. Metadata files
also have publisher SHA-1 checksums. Every completed download has a local SHA-256
receipt. The monthly traffic publisher does not expose a separate checksum here;
the importer checks its pinned length/ETag, local SHA-256, BZip2 integrity while
reading, and sample totals against the per-article Analytics API.

## Commands and recovery

Run from the repository root with Python 3 and the existing Node dependencies:

```powershell
python scripts/import-catalogue-index.py --month 2026-09 --wiki-date 20261001 --stage build
npx tsx scripts/verify-catalogue-index.ts .cache/catalogue-index/2026-09-20261001
npx tsx scripts/calibrate-catalogue-index.ts .cache/catalogue-index/2026-09-20261001
python scripts/import-catalogue-index.py --month 2026-09 --wiki-date 20261001 --stage export
npx tsx scripts/publish-catalogue-index-preview.ts --expected-host=ep-wispy-salad-b43s6ff8.c-6.us-east-2.aws.neon.tech --directory=.cache/catalogue-index/2026-09-20261001
```

Preview publication requires `.env` to identify `NEON_BRANCH=vercel-preview`, with
both database URLs matching the independently verified Preview endpoint. For a
Production publication, use `--target=production` only after the Production schema
migrations and ledger entries are in place; the CLI then requires `NEON_BRANCH=production`
and both URLs to match the verified Production endpoint. Keep credentials out of
reports and command output.

Rerun the same command after interruption. Partial downloads resume via HTTP Range
and If-Range; changed sources or refused nonzero ranges retain partial bytes and fail.
Completed files are hash-verified rather than downloaded again. SQLite commits source
offsets atomically with inserted articles or traffic increments. Reopening gzip/BZip2
replays decompression to the checkpoint, but committed traffic is never added twice.
Checkpoint replay uses large buffered reads instead of parsing skipped rows. On
Windows with 7-Zip installed, add `--native-7zip` to the Python build command for
faster replay. Long builds can run as hidden background workers; monitor the ignored
cache's `worker.log`, `worker.error.log` and `worker.json`.
OS file locks prevent simultaneous staging writers and duplicate downloads.

Export is deterministic and safely replaces an incomplete local export. Publication
verifies each compressed chunk, skips already-uploaded matching chunks,
checks complete rank coverage, and activates the snapshot only after all chunks exist.
Existing cards in the target database have rarity and ATK recalibrated in the same transaction as the
active-snapshot switch; DEF and its freshness timestamp are preserved. Old snapshots
are retained. Export/publication require a passing API verification for the same source
identity. Local source files/checkpoints are ignored under `.cache/`; preserve them
for cheap retries.

## Storage and runtime

Preview has a 1 GiB logical database limit, so a seven-million-row Postgres table
with multiple indexes is inappropriate. Articles are stored in immutable, compressed
chunks of 4,096 records per rarity. Each record holds page ID, title, views and byte
length. A random rank determines one chunk and one record; chunk checksums and bounded
decompression protect integrity. Runtime metadata cache lasts 60 seconds and the
in-process chunk cache is limited to 64 chunks.

The publisher checks database headroom before a new upload. This layout is sufficient
for the initial Preview experiment, not a promise of large-scale full-catalog search.
At much larger traffic, serve immutable chunks from object storage/CDN and keep only
snapshot/policy metadata in Postgres. No additional paid infrastructure is provisioned.

Preview pack discovery and missing-rarity top-ups sample source candidates from the
requested rarity instead of trying to find a rare article through random Wikipedia
requests. Hydration remains bounded and falls back to existing card stock on upstream
failure. It does not hydrate all five cards from the entire source index on every pack.
Published pack odds are unchanged.

## Calibration and Production activation

All six floors come from the complete eligible traffic histogram. Cumulative target
shares are L 0.06%, UR 0.49%, SR 2.89%, R 9.39%, UC 28.19%. These approximate the
population proportions in the supplied WikiMasters reference, rather than assuming
equal traffic distributions between languages. Floors round to two significant digits,
equal-view articles stay together, and exact resulting populations are recounted.

Production runtime uses the index only when `VERCEL_ENV=production`,
`NEON_BRANCH=production`, and `WIKIDECKS_SOURCE_INDEX_ENABLED=true`; Prisma also checks
the configured expected database host before connecting. Without all guards, the app
continues to use the established pack policy. Production schema and index publication
must be completed before deploying code that enables the index.

## Validation

Python importer tests cover resumed ranges, corrupt caches, changed sources, exclusive
locks, SQL title escaping/eligibility, interrupted traffic aggregation and incomplete
English coverage. TypeScript tests cover complete histogram calibration, malformed
chunks, final partial chunk ranks, Production bypass and Preview destination checks.
Run Python tests with `PYTHONPATH=scripts` and
`python -m unittest catalogue_index.test_importer`.

Actual run results are recorded after activation in the dated calibration report and
the ignored cache's Preview/Production publication reports and `verification.json`.


## Ready Preview deployment — 2026-10-14

- Preview: https://wiki-decks-b9l6mxwyc-wiki-decks.vercel.app
- Deployment: `dpl_85sjikEf4G1YRhzgD7U4XGVQ3eYP`, target Preview, state READY.
- Access was restored through user-approved Vercel CLI sign-in (`64.1.0`). The connector still returns project access errors; use the authenticated CLI with explicit WikiDecks scope/project.
- Deployed a frozen dirty-working-tree snapshot from `.cache/vercel-preview-release/20261014-source-index/source`, based on commit `e5101dcf1d7140a22733971d35e7cf230634bde5`. It is not a clean committed release. Source digest: `59485712adf07e96d84f1cb0b42e9bd2ba309b05d6bacd48461d292628f45433`.
- Snapshot build command is `npm run build` (Prisma generation + Next build), without migrations or cron configuration. Remote compilation, lint and typecheck passed. Preview reports all 49 migrations already applied.
- Deployment-only `NEON_BRANCH=vercel-preview` and `WIKIDECKS_EXPECTED_PREVIEW_DATABASE_HOST=ep-wispy-salad-b43s6ff8.c-6.us-east-2.aws.neon.tech` enforce the independently verified Preview destination before Prisma initializes. Three new guard tests and five related safety/integrity tests passed locally; typecheck passed.
- Hosted `/api/catalog/source-stats` returned 7,253,099 source articles; eligible index 6,801,873; counts C 4,905,542 / UC 1,261,004 / R 439,101 / SR 162,870 / UR 29,121 / L 4,235; window September 1–30, 2026. Landing page loaded. Authenticated catalog/pack-opening flow still needs user acceptance.
- Production before/after matched `wiki-decks-38pp1p6lf-wiki-decks.vercel.app`, commit `da6bb536e146078c18802f0a4c2a837f3b494216`; project build command unchanged. No Production deployment, migration, alias promotion, Git commit or push performed.
- Verification incident: `vercel curl` unexpectedly generated a project-wide automation bypass before failing. It was immediately revoked without using it for a request. Read-back confirmed zero automation bypasses and existing Vercel Authentication retained. Avoid `vercel curl` here; use the signed-in browser for protected Preview checks.
- This entry supersedes earlier statements that the new source-index runtime had not been deployed.

## Production source-index publication — 2026-10-15

- User authorized activating the complete indexed pack pool in Production.
- Applied and recorded the source-index schema migration and Production branch marker
  on the verified Production Neon branch before publishing index data.
- Published snapshot `f5853495421d9dacd2dd7e37d542e1a9`: 6,801,873 eligible articles,
  with C 4,905,542 / UC 1,261,004 / R 439,101 / SR 162,870 / UR 29,121 / L 4,235.
- The calibrated thresholds are C 0, UC 200, R 1,100, SR 4,600, UR 24,000, L 100,000.
  All 346 existing Production cards were recalibrated. Database size after publication
  was about 140 MiB.
- Vercel Production variables are set for the `production` branch, explicit index
  activation and verified Production hostname. They take effect on a new deployment.
- Production application deployment is pending final repository validation and push.
