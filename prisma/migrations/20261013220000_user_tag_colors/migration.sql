CREATE TABLE "user_tag_colors" (
 "userId" TEXT NOT NULL,
 "name" TEXT NOT NULL,
 "color" TEXT NOT NULL,
 CONSTRAINT "user_tag_colors_pkey" PRIMARY KEY ("userId", "name"),
 CONSTRAINT "user_tag_colors_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
