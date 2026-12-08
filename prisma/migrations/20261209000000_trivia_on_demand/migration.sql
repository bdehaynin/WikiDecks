-- Claims a card for on-demand trivia generation (see trivia-on-demand.ts).
ALTER TABLE "cards" ADD COLUMN "trivia_requested_at" TIMESTAMP(3);
