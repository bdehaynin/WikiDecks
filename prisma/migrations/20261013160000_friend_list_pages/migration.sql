-- Support keyset-ordered accepted-friend pages without sorting each user's
-- complete relationship set before returning the first bounded page.
CREATE INDEX "friendships_addressee_status_updatedAt_id_idx"
ON "friendships" ("addresseeId", "status", "updatedAt", "id");

CREATE INDEX "friendships_requester_status_updatedAt_id_idx"
ON "friendships" ("requesterId", "status", "updatedAt", "id");
