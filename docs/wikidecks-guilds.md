# WikiDecks guilds

Implemented from [the WikiMasters reference](wiki-masters-guilds.md).

## Player experience

`/guilds` provides Home, Chat, Members, and Leaderboard sections. `?tab=home|chat|members|leaderboard` links directly to a section.

- Guild creation is free. Names use the existing 3–30 character minimum/maximum, descriptions allow 200 characters, and the optional badge tag is generated when omitted.
- Any member can invite an accepted friend. Invitations appear in the notification bell and the guild inbox. Accepting joins the guild and clears outstanding invitations; declining dismisses the selected invitation.
- Open guilds also support `/guilds?invite=<id>&name=<name>` links. These survive login/registration and are cleared after responding. Existing private/application guilds require a stored friend invitation; public directory visibility does not grant access.
- Only leaders can edit, kick, or transfer leadership. A leader with other members must transfer before leaving. The last member leaving dissolves the guild.
- Each member can request one catalogue card, replace the request, or remove it. A green border identifies a spare copy available to give. Gifting targets the selected request, including when multiple people want the same article.
- A giver must keep at least one copy. Favorite copies, auctions, pending trades, and active/ready battle copies cannot be donated. There is no donor daily cap. A recipient can receive one gift per UTC day, even after leaving, rejoining, or changing guilds.
- Chat supports 1,000 characters, Enter to send, Shift+Enter for a newline, and date grouping. Joins and gifts also appear in chat/activity.

## Weekly competition

Weeks run Monday 00:00 UTC through the following Monday, exclusive. Scores include 500 points per player duel win, one point per coin actually earned by an auction seller (after a buyout fee), and gift influence: C 100, PC 200, R 300, SR 500, UR 1,000, L 2,000. Bot duels and participation do not earn weekly points. Both reference battles and the existing player duel engines record wins. Collection power still contributes to the separate player leaderboard, and no longer determines guild ranking.

`GuildActivity` records dated events inside the same transaction as the battle settlement, auction settlement, or gift. A unique source key prevents duplicate scoring. Events remain attributed to the guild where they were earned, so changing guilds does not move accumulated points. The guild dashboard, directory, and public leaderboard use these weekly events. `User.guildScoringDisabled` supports sanction exclusion at recording and ranking time; it is a server-side moderation field, not a player setting.

The protected `/api/cron/guild-weekly-reset` job runs Mondays. It settles the preceding week and pays 100/50/25 WikiCoins directly to eligible members of the top three guilds, with guild ID breaking tied scores. Recipients must still belong to that guild and have joined before the week ended. Settlement and the unique `week:YYYY-MM-DD` ledger entry commit together. Retrying cannot pay twice; dated scores need no destructive counter reset, so a delayed job preserves new-week activity. The former monthly cron URL aliases weekly settlement. Existing vault balances and monthly fields are retained for compatibility; the active schedule no longer pays monthly vault prizes.

## Integration and deployment

The new member-only `GET /api/guilds/home` returns the board, invitations, weekly splits, top donors, lifetime influence, wishlist eligibility, and recent activity. `POST` to the same route handles `edit`, `invite`, `decline`, `transfer`, `kick`, and `clear-wishlist`. Existing create, join, leave, chat, and gift routes remain supported. Wishlist setting accepts POST/PUT, and DELETE removes the request. Gifts accept a `wishlistId` alongside the exact `userCardId`.

Deploy migration `20261014120000_guild_weekly` before running the new application. It creates activity, invitation, and persistent recipient-quota tables; adds the scoring sanction flag; converts legacy officers to members; and preserves existing daily gift receipts. Historical collection/monthly scores are not converted into weekly events. Weekly scoring begins with new activity after deployment. Configure the existing `CRON_SECRET` for the Monday job.

The existing 20-member capacity is retained because the reference's server cap is unknown. The app retains its visibility-aware polling infrastructure: chat refreshes every five seconds, guild state every fifteen seconds, and guildless invitations every thirty seconds. Supabase subscriptions and the expired charity event are not introduced.

## Verification

The full suite passed (1,443 tests at implementation time), with dedicated coverage for week boundaries, scoring idempotency, payout replay, leader permissions, invitations, and dashboard interactions. The migration and real PostgreSQL transactions were exercised on an expiring isolated Neon branch, including targeted gifts, two gifts by one donor, the quota across rejoining, leadership transfer, kicking, and payout replay. Production data was not migrated as part of implementation.
