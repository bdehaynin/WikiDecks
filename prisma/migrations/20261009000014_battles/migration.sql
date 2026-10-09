-- Tactical 1v1 duels and multiplayer group battles.
--
-- Five tables, all additive:
--   * `tactical_duels`: challenge decks (exact UserCard ids), HP, turn,
--     spent copies and the open turn's keyed quiz. Statuses are plain
--     strings (CHALLENGED/ACCEPTED/ACTIVE/COMPLETED/DECLINED/CANCELLED) so
--     future states need no migration — same convention as Trade/Duel.
--   * `battle_rooms`: lobby keyed by unique `WK-XXXX` code, card order,
--     round index and the live round's keyed quiz.
--   * `room_members`: one seat per player with fielded copy, readiness and
--     score. Deleting a fielded copy cascades the seat (the member must
--     rejoin); deleting a user cascades everything they touched.
--   * `room_invites`: direct invites, unique per room/invitee.
--   * `battle_answers`: one graded row per room/round/member — retries and
--     double submits converge instead of double-scoring.

-- CreateTable
CREATE TABLE "tactical_duels" (
    "id" TEXT NOT NULL,
    "challengerId" TEXT NOT NULL,
    "opponentId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CHALLENGED',
    "challengerDeck" TEXT[] NOT NULL DEFAULT '{}',
    "opponentDeck" TEXT[] NOT NULL DEFAULT '{}',
    "challengerHp" INTEGER NOT NULL DEFAULT 0,
    "opponentHp" INTEGER NOT NULL DEFAULT 0,
    "turnUserId" TEXT,
    "usedCards" TEXT[] NOT NULL DEFAULT '{}',
    "winnerId" TEXT,
    "currentQuiz" JSONB,
    "currentAttack" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "tactical_duels_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tactical_duels_challengerId_status_idx" ON "tactical_duels"("challengerId", "status");

-- CreateIndex
CREATE INDEX "tactical_duels_opponentId_status_idx" ON "tactical_duels"("opponentId", "status");

-- AddForeignKey
ALTER TABLE "tactical_duels" ADD CONSTRAINT "tactical_duels_challengerId_fkey" FOREIGN KEY ("challengerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tactical_duels" ADD CONSTRAINT "tactical_duels_opponentId_fkey" FOREIGN KEY ("opponentId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tactical_duels" ADD CONSTRAINT "tactical_duels_winnerId_fkey" FOREIGN KEY ("winnerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "battle_rooms" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'LOBBY',
    "cardOrder" TEXT[] NOT NULL DEFAULT '{}',
    "roundIndex" INTEGER NOT NULL DEFAULT 0,
    "currentQuiz" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "battle_rooms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "battle_rooms_code_key" ON "battle_rooms"("code");

-- CreateIndex
CREATE INDEX "battle_rooms_status_createdAt_idx" ON "battle_rooms"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "battle_rooms" ADD CONSTRAINT "battle_rooms_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "room_members" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userCardId" TEXT NOT NULL,
    "ready" BOOLEAN NOT NULL DEFAULT false,
    "score" INTEGER NOT NULL DEFAULT 0,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "room_members_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "room_members_roomId_userId_key" ON "room_members"("roomId", "userId");

-- CreateIndex
CREATE INDEX "room_members_roomId_idx" ON "room_members"("roomId");

-- AddForeignKey
ALTER TABLE "room_members" ADD CONSTRAINT "room_members_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "battle_rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_members" ADD CONSTRAINT "room_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_members" ADD CONSTRAINT "room_members_userCardId_fkey" FOREIGN KEY ("userCardId") REFERENCES "user_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "room_invites" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "inviterId" TEXT NOT NULL,
    "inviteeId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "room_invites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "room_invites_roomId_inviteeId_key" ON "room_invites"("roomId", "inviteeId");

-- CreateIndex
CREATE INDEX "room_invites_inviteeId_status_idx" ON "room_invites"("inviteeId", "status");

-- AddForeignKey
ALTER TABLE "room_invites" ADD CONSTRAINT "room_invites_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "battle_rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_invites" ADD CONSTRAINT "room_invites_inviterId_fkey" FOREIGN KEY ("inviterId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "room_invites" ADD CONSTRAINT "room_invites_inviteeId_fkey" FOREIGN KEY ("inviteeId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "battle_answers" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "roundIndex" INTEGER NOT NULL DEFAULT 0,
    "userId" TEXT NOT NULL,
    "correct" INTEGER NOT NULL,
    "answeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "battle_answers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "battle_answers_roomId_roundIndex_userId_key" ON "battle_answers"("roomId", "roundIndex", "userId");

-- CreateIndex
CREATE INDEX "battle_answers_roomId_roundIndex_idx" ON "battle_answers"("roomId", "roundIndex");

-- AddForeignKey
ALTER TABLE "battle_answers" ADD CONSTRAINT "battle_answers_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "battle_rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "battle_answers" ADD CONSTRAINT "battle_answers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
