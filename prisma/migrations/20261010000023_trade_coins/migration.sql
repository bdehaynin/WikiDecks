-- Wikicoin stakes on direct trades: each side may add coins on top of
-- their cards. Balances are re-checked at acceptance (holdings move between
-- proposal and answer), and the swap transfers both directions in the same
-- transaction as the card moves.

ALTER TABLE "trades" ADD COLUMN "senderCoins" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "trades" ADD COLUMN "receiverCoins" INTEGER NOT NULL DEFAULT 0;
