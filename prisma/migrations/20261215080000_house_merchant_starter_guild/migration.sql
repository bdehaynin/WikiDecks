-- Game-run ("house") accounts and the starter guild.
-- House accounts are never players: no password (cannot sign in), kept out of
-- every ranking, never bid. The starter guild is led by a house account that
-- is not a member, and is labelled as run by the game everywhere it shows.
ALTER TABLE "users" ADD COLUMN "isHouse" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "guilds" ADD COLUMN "isHouse" BOOLEAN NOT NULL DEFAULT false;

-- Usernames contain spaces, which the player sign-up and rename rules reject,
-- so no player can hold or later take these names. `.invalid` emails can
-- never receive mail or match an OAuth sign-in.
INSERT INTO "users" (
  "id", "username", "email", "isHouse", "guildScoringDisabled", "coins",
  "freeBoosters", "bio", "profilePublic", "createdAt", "updatedAt"
) VALUES
  (
    'house_merchant', 'Quill the Merchant', 'quill@house.wiki-decks.invalid',
    true, true, 0, 0,
    'Run by the WikiDecks game, not a player. Quill lists a few cards every day at opening prices from a fixed rarity table, never bids and takes no friend requests or trades. Coins paid to Quill leave the game.',
    true, NOW(), NOW()
  ),
  (
    'house_guides', 'WikiDecks Guides', 'guides@house.wiki-decks.invalid',
    true, true, 0, 0,
    'Run by the WikiDecks game, not a player. Hosts the starter guild for new players.',
    true, NOW(), NOW()
  )
ON CONFLICT DO NOTHING;

INSERT INTO "guilds" (
  "id", "name", "tag", "description", "accessType", "maxMembers", "leaderId",
  "isHouse", "createdAt", "updatedAt"
)
SELECT
  'house_starter_guild', 'Newcomers'' Lodge', 'NEW',
  'Starter guild run by the WikiDecks game. Open to all: chat, gift wishlist cards and learn the ropes. Not ranked on the guild boards. Leave anytime to join or found a player guild.',
  'OPEN', 30, 'house_guides', true, NOW(), NOW()
WHERE EXISTS (SELECT 1 FROM "users" WHERE "id" = 'house_guides' AND "isHouse")
ON CONFLICT DO NOTHING;

INSERT INTO "guild_messages" ("id", "guildId", "authorId", "content", "createdAt")
SELECT
  'house_starter_guild_welcome', 'house_starter_guild', 'house_guides',
  'Welcome to Newcomers'' Lodge! This starter guild is run by the WikiDecks game, and no player leads it. Say hello, add a card to the guild wishlist, and leave anytime to join or found a player guild.',
  NOW()
WHERE EXISTS (SELECT 1 FROM "guilds" WHERE "id" = 'house_starter_guild')
ON CONFLICT DO NOTHING;
