CREATE TABLE "pack_action_windows" (
    "user_id" TEXT NOT NULL,
    "window_started_at" TIMESTAMP(3) NOT NULL,
    "request_count" INTEGER NOT NULL DEFAULT 0,
    "verified_until" TIMESTAMP(3),

    CONSTRAINT "pack_action_windows_pkey" PRIMARY KEY ("user_id"),
    CONSTRAINT "pack_action_windows_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);
