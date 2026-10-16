ALTER TABLE "trades" ADD COLUMN "parentTradeId" TEXT;

CREATE INDEX "trades_parentTradeId_idx" ON "trades"("parentTradeId");

ALTER TABLE "trades"
  ADD CONSTRAINT "trades_parentTradeId_fkey"
  FOREIGN KEY ("parentTradeId") REFERENCES "trades"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "trade_cards"
  ADD COLUMN "snapshotAtk" INTEGER,
  ADD COLUMN "snapshotDef" INTEGER,
  ADD COLUMN "snapshotRarity" "Rarity",
  ADD COLUMN "snapshotIsShiny" BOOLEAN;
