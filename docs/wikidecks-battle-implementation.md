# Wikidecks battles

The main **Battle** navigation opens `/battle`. This implements the observable
rules in the local WikiMasters battle reference using
Wikidecks accounts, card copies, PostgreSQL and WikiCoins.

- Challenge accepted friends, then each player locks three owned card copies.
  HP is summed DEF. Both decks ready starts play with a random first attacker.
- Alternate attacks with unused cards. The defender answers two or three
  article questions, individually; each first choice persists immediately.
  The attacker sees question and answer progress on a read-only board.
- Damage is `round(ATK * wrong / total)`. KO ends immediately; otherwise after
  six attacks compare HP ratio, raw HP, then award a perfect tie to the last
  defender. Turn history records full damage, including overkill.
- Results include both HP bars, rewards, head-to-head wins and perfect defenses.
  Winner/loser receive 50/10 WikiCoins atomically, including forfeits. Cancelled
  or expired challenges pay nothing. Unfinished matches expire 24 hours after
  creation; expiry is enforced on access and by copy-lock checks.
- Challenge quotas: 3/day free, 20/day active PRO. Only sending counts. Group
  creation quotas are separate: 3/day free, 10/day active PRO. Joining and
  accepting do not consume quotas. All quotas reset at midnight UTC and are
  serialized by a database user-row lock.
- Groups use six-character unambiguous codes, 3–300 participants, optional
  Rare-or-higher card proposals, up to 15 randomly selected proposed/catalogue
  cards, and one shared question per card. Each question lasts 15 seconds,
  followed by a four-second reveal with option counts. Correct answers earn
  30 points if fewer than 10% of all participants got it, 20 if at most half
  did, otherwise 10. Missing/wrong answers earn zero. No speed/rarity bonus
  and no group coin payout. Rankings share places for equal scores.
- The host can leave the lobby; hosting passes to the next remaining player.
  Late joins and late answers are rejected. Deadline advancement does not
  require the host: any subsequent read advances the persisted server clock,
  including catching up after everyone disconnects.

## Deliberate implementation choices

The reference does not disclose its quiz generator. Wikidecks generates
real questions about the article (AI-written trivia when it exists, else
`articleQuestions`), with four shuffled options and no exact dates or figures; decks without sufficient text are rejected with
an actionable message. Before an AI question is saved, a second model call answers it
from the article without the marked key; any disagreement, or two wrong
options anyone could dismiss, drops it (`secondReading`). Questions do not ask about card stats. All deck quizzes
are prepared synchronously after both decks lock, so there is no separate
long-running `generating_quizzes` screen. Groups can run fewer than 15 questions
if the available catalogue is small.

Wikidecks uses visibility-aware polling (two seconds on boards, five on the hub)
instead of Supabase broadcasts. Live group reads avoid write locks unless a
deadline is due. Correct keys and article source text are removed from public
responses; only answered duel questions and closed group questions reveal
their answers. Match state, quizzes, choices and snapshots persist in the
database rather than process memory. No new external services are required.

The reference leaves forfeit payouts and host migration unspecified. The
explicit Wikidecks policies above are also shown in the UI.

Legacy `/duels` modes and APIs remain available to resume existing matches;
new navigation, friend challenge links and bell notifications use `/battle`.
New data lives in `wiki_battles` and `wiki_parties`, so existing games are not
rewritten. Their copy locks are integrated with trades, auctions, crafting,
dusting and legacy battles.

## Installation and validation

Apply `prisma/migrations/20261014090000_reference_battles/migration.sql` through
the normal migration pipeline **before running this version**:

```sh
npm run db:deploy
npm run db:generate
```

The additive migration creates the battle/group tables, foreign keys and
lookup indexes. It does not modify player balances or existing game rows.

Engine tests cover the reference's observed damage, tie rules, timed group
scoring, disconnect catch-up and response-key privacy. Transaction-boundary
tests cover membership, quotas, deck ownership/locking, immutable answers,
expiry and exactly-once settlement. Component tests cover immediate answer
submission and restoring saved choices.

An opt-in real PostgreSQL check is available for a **disposable branch**:

```sh
# Supply the isolated branch's direct connection, never a production URL.
BATTLE_TEST_DATABASE_URL='…' node --conditions=react-server --import tsx scripts/verify-wiki-battles.ts
```

On 14 October 2026 the migration and this integration script passed on the
isolated Neon branches `codex-wiki-battles-20261014` and
`codex-wiki-battles-final-20261014`, forked from `vercel-preview`
and set to expire on 15 October. The script verified actual concurrent deck
submissions, snapshot stability, six turns and tie settlement, card release,
concurrent forfeit idempotency, concurrent quota enforcement, simultaneous group
joins, catalogue top-up, timed advancement, late-answer rejection and final
ranking without group coin payouts. It creates only uniquely named synthetic
fixtures on the supplied database. Neither production nor the shared preview
database was modified. It does not replace a multi-browser flow
check or a 300-player capacity test.
