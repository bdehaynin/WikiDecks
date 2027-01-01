-- The switch of the "a friend is waiting for you" email, on by default like the auction emails.
ALTER TABLE "users" ADD COLUMN "emailFriends" BOOLEAN NOT NULL DEFAULT true;
