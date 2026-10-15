-- Battle-lock checks find active tactical decks by array overlap and ready
-- group seats by their exact owned-copy ID. These indexes keep those checks
-- bounded as duel history and room membership grow.
CREATE INDEX "tactical_duels_challenger_deck_gin_idx"
ON "tactical_duels" USING GIN ("challengerDeck");

CREATE INDEX "tactical_duels_opponent_deck_gin_idx"
ON "tactical_duels" USING GIN ("opponentDeck");

CREATE INDEX "room_members_user_card_id_idx"
ON "room_members"("userCardId");
