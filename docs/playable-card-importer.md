# Playable card importer

The separate GitHub Actions job turns the verified English Wikipedia source
index into real `cards` rows. Each imported row is built by the same profile
pipeline used for a newly discovered pack card: canonical title, short summary,
article lead extract, screened image, pageviews, rarity, Q-Score inputs, and the
current ATK/DEF formula. Card insert/update triggers also maintain the pack draw
slots and category counts.

The importer first refreshes existing cards whose summary, extract, or current
stats are missing. It then walks the source index by rarity and attack value. Its
separate cursor does not depend on the older preview-enrichment cursor. Writes are
idempotent: the card upsert may finish before its checkpoint, and a later run can
repeat that article safely.

The worker reserves attempts before network calls, shares the daily 10,000-attempt
ceiling, serializes Wikimedia requests with a one-second minimum gap (including
retries), caps each run at 3,300 requests and 55 minutes, and stops before the
internal 40 GiB storage pause. The attempt ceiling is not a throughput promise;
full profiles need multiple requests per article, so actual daily card counts are
lower. A later run resumes from the last committed batch.

Paid pack purchases use the existing rarity-stratified draw-slot sampler and load
only a bounded candidate set. They no longer fetch every `cards` row into memory.

The restricted `wikidecks_catalogue_worker` role can read and write card data plus
the trigger-maintained draw/category tables. It cannot read player records, alter
balances or ownership, delete cards, create tables, or activate a source index.
Its direct session holds the advisory lock; Prisma writes use the worker's pooled
connection.

The migration and role grants were applied to Neon Preview branch
`br-autumn-union-b4tdw0zu` and Production branch `br-plain-star-b4u9jjd1` on
October 16, 2026. The Preview worker refreshed 230 existing cards and imported
10 new cards; its draw-slot count matched the full card count after the run.
Production's schema is ready, but this importer has not yet run there. Its
existing daily attempt quota was already exhausted on the validation day, so
the first Production import should run after the next UTC quota reset. Verify
that it reports inserted or refreshed rows and that the draw-slot count tracks
the cards table.

## Rotating theme commons

The import walks the index from the most read articles down, so few Common and
Uncommon cards exist and a narrow weekly theme can hold only a handful. Each run
therefore starts with the rotating themes on sale and next week's theme. For each
one that holds fewer than 150 Commons and Uncommons, and was not listed in the last
six days, it lists the articles directly in the theme's 15 largest categories on
Wikipedia (one request each), and queues up to 300 that have no card yet in
`rotating_theme_import_queue`. Those articles are imported before the index walk,
within the same daily ceiling; most are little-read, so they become Commons and
Uncommons. A queued article joins its theme when the theme is rebuilt (the
`/api/cron/rotating-themes` cron at 08:30 UTC), even if the 20 categories kept on
its card do not name the theme. Set `ROTATING_THEME_IMPORTS=false` on the worker to
skip the queue.
