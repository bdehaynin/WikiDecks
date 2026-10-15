-- Switch purchase-ledger currency defaults from CAD to USD.
--
-- Only the column *defaults* change: historical `coin_purchases` and
-- `pack_recharges` rows keep the currency they were actually charged in,
-- and the webhook records `session.currency` per event regardless. New
-- rows default to 'usd', matching `STRIPE_CURRENCY`.

ALTER TABLE "coin_purchases" ALTER COLUMN "currency" SET DEFAULT 'usd';
ALTER TABLE "pack_recharges" ALTER COLUMN "currency" SET DEFAULT 'usd';
