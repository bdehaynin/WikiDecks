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
`br-autumn-union-b4tdw0zu` on October 16, 2026 and verified read-only. Production
has not been migrated or populated by this change. Before the importer is enabled
there, deploy the reviewed code and migration to `main`, then confirm the first
restricted-worker run reports new or refreshed card rows and the pack draw-slot
count increases.
