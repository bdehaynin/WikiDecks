# WikiMasters battle system — reference documentation

Reverse-engineered from the live site `https://www.wiki-masters.com` on 14 October 2026
(deployment `dpl_5zgsghNovuPWzFyqKbherQkQCbwB`).
Covers **1v1 duels** (`/battle`, `/battle/<id>`) and **group battles** (`/battle/groupe/<code>`).

## Method and scope

- Authenticated, **read-only** inspection through the site's own UI and official API
  responses in the logged-in session. No challenge was sent, no message written, no
  group created, nothing purchased. Two completed 1v1 battles from the account's own
  history were re-read via `GET /api/battles/<id>`; one bogus group code (`ABCDEF`)
  was opened to capture the group route's error state and JS chunk.
- Static analysis of the served (unminified-structure, minified-identifier) Next.js /
  Turbopack chunks: 1v1 detail `0jn_lo-6et3xq.js` (38 KB), battle hub
  `0rrv0dz9jizva.js` (28.5 KB), group page `125v.hzdv.m4v.js` (35 KB), shared
  constants module `97700` inside `03sfh3q0u~720.js`. No sourcemaps are published.
- Public (logged-out) bundles contain **no** battle code: `/battle` redirects to
  `/login` and the battle/group chunks are route-split behind auth.
- Each section below is labelled **observed** (seen in UI, API payload, or chunk
  string), **inferred** (best reading of client code), or **unknown** (server-side,
  not recoverable from this position). Server internals (question generator,
  matchmaking, anti-cheat) cannot be established this way.

---

## 1. 1v1 duels

### 1.1 Entry and interface (observed)

- `/battle` header: `Bataille` + `BETA` badge, `Comment ça marche ?` help button,
  daily counter `0/3 défis envoyés aujourd'hui`, two CTA buttons
  (`Défier un ami`, `Groupe`), then `Historique des batailles`: rows
  `vs <username>` + date + status pill (`Victoire` green / `Défaite` red /
  `Annulée` grey), each linking to `/battle/<uuid>`, plus a per-row message button
  (`Message à <username>`).
- `Défier un ami` opens `Choisir un adversaire — Sélectionnez un ami à défier` with
  a `Rechercher un ami` search field and one row per accepted friend + `Défier`
  button, `Annuler` to close. (Modal inspected, never confirmed.)
- Help dialog `Comment fonctionnent les batailles ?` (full text, observed):
  1. `Commence par défier un ami. Le défi passe en sélection de deck après acceptation.`
  2. `Chaque joueur choisit 3 cartes. Les PV de départ sont la somme des DEF du deck. Une carte déjà utilisée ne peut plus attaquer une deuxième fois.`
  3. `À ton tour, tu choisis 1 carte attaquante. Ton adversaire répond à un quiz sur cette carte. Les dégâts sont calculés selon les erreurs : dégâts = ATK × (réponses fausses / total).`
  4. `La bataille se termine si un joueur tombe à 0 PV. Si les 2 joueurs ont utilisé toutes leurs cartes sans KO, le gagnant est celui avec le meilleur ratio PV restants / PV max, puis PV bruts. En égalité parfaite, le défenseur du dernier tour gagne.`
  5. `Limite de défis : 3 par jour. Tu peux annuler un défi en attente ou abandonner une bataille avec [forfeit icon].`

### 1.2 Lifecycle and API (observed + inferred)

Row statuses (hub pill mapping, chunk-observed): `pending` → `Défi reçu`
(opponent side) / `En attente` (challenger side); `deck_selection` → `Sélection`
(blue); `generating_quizzes` → `Génération…` (purple); `active` → `En cours`
(orange); `completed` → `Victoire`/`Défaite`; `cancelled` → `Annulée`. The hub
splits rows into live (`pending, deck_selection, generating_quizzes, active`)
vs history (`completed, cancelled`). Quizzes are therefore generated
server-side **after both decks are locked**, before the first attack.

Challenge creation: `POST /api/battles {opponent_id}` (chunk-observed; modal
button per friend, never clicked here). Quota is returned inline
(`{challenge_quota}`) and errors render in the modal (`Impossible de…`).

All mutations are `PATCH /api/battles/<id>` with an `action` body (chunk-observed):

| Action                 | Body                                                    | Observed effect                                                                                                                  |
| ---------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `accept`               | `{action:"accept"}`                                     | Challenge → deck selection; broadcasts realtime `battle_updated {newStatus:"deck_selection"}`                                    |
| `withdraw_invite`      | `{action:"withdraw_invite"}`                            | Challenger cancels pending → `cancelled`, back to `/battle`                                                                      |
| `decline`              | `{action:"decline"}`                                    | Opponent declines → `cancelled`, back to `/battle`                                                                               |
| `submit_deck`          | `{action:"submit_deck", card_ids:[3 ids]}`              | Locks your 3-card deck; broadcasts `deck_ready`                                                                                  |
| `submit_attack`        | `{action:"submit_attack", attack_card_id}`              | Starts your attack; server returns `game_state` incl. `pendingAttack.questions`; broadcasts `attack_submitted`                   |
| `submit_single_answer` | `{action:"submit_single_answer", questionId, answerId}` | Answers one question immediately on select; returns `game_state` + `last_turn` when the turn grades; broadcasts `defense_graded` |
| `forfeit`              | `{action:"forfeit"}`                                    | Abandon (confirm dialog `Abandonner et perdre la bataille ?` → `Confirmer l'abandon`); state refetched                           |

Reads: `GET /api/battles` → `{battles[16 in this account], challenge_quota:{used:0, limit:3, resets_at:"2026-10-15T00:00:00.000Z"}}`
(daily quota resets at **midnight UTC**; client constants
`BATTLE_CHALLENGES_PER_DAY_FREE = 3`, `BATTLE_CHALLENGES_PER_DAY_PREMIUM = 20`,
and the help fallback reads `3 par jour (20 pour Pro/VIP)`). `GET
/api/battles/<id>` → `{battle, decks[2], quizPayloads, shinyCardIds}` (details
§1.4).

### 1.2.1 Invitation, accept/refuse, and card selection (observed)

- **Who can be challenged:** the `Défier un ami` modal (`Choisir un adversaire —
Sélectionnez un ami à défier`, search field `battle-friend-search`,
  `Rechercher…`) lists **accepted friendships only** (`GET /api/friends` →
  `friendships.filter(status === "accepted")`, one row per friend + `Défier`,
  `Annuler` to close). Sending = `POST /api/battles {opponent_id}`; the invitee
  is notified by push (`battle_invite → /battle`).
- **Receiving:** the hub row shows the `Défi reçu` pill; opening it renders the
  pending view `Défi de bataille — <username> vous défie en bataille !` with two
  buttons: primary `Accepter le défi` (`Acceptation…` while loading → `accept`
  action → `deck_selection` + `battle_updated` broadcast) and secondary
  `Décliner` (`decline` → `cancelled`, back to `/battle`). The hub's row-level
  cancel button maps the same way: pending + I'm challenger → `withdraw_invite`,
  pending + I'm opponent → `decline`, anything live → `forfeit`
  (failure toast: `Impossible d'annuler la bataille.`).
- **Expiry:** both the pending and deck views carry the note `La bataille est
annulée sans vainqueur 24 h après [le défi / l'envoi du défi] si elle n'est
pas terminée.` — unanswered/unfinished battles auto-cancel with **no winner**
  24 h after the challenge.
- **Card selection:** the deck view reads `Sélection du deck — Choisissez 3
cartes pour affronter <username>` + `Vos PV seront la somme des DEF de vos
cartes`. `Choisir mon deck` opens a card-picker modal whose confirm calls
  `submit_deck` with the picked id list (`card_ids`); the picker grid itself
  lazy-loads a chunk that never renders without an active selection, so its
  filters/validation strings are **unobserved** (no constraint strings beyond
  "3 cartes" exist in the loaded client). Both decks in → `deck_ready`
  broadcasts → server `generating_quizzes` → `active`. Shiny-owned picks are
  flagged client-side (`is_shiny` when the card id is in `shinyCardIds`) with no
  visible battle-mechanical effect.

### 1.3 Turn flow (observed)

- Deck selection: see §1.2.1 (screen text, picker, `submit_deck`, `generating_quizzes`).
- Phases in `game_state.phase`: `"attack"` then `"quiz"`. Attacker picks one unused
  card (`Une carte déjà utilisée ne peut plus attaquer`); server generates the quiz
  on the **attack card** and returns it as `pendingAttack {attackCardId,
attackerUserId, questions[]}`; phase flips to `quiz` and the **defender** answers.
- Turns strictly alternate until each side has attacked 3 times (6 turns max, one
  per card). Observed battles: `turnNumber:7` after 6 played turns; `usedCardIds`
  length 3 per player. First attacker looks random — see §4.1 (4 vs 5 split).
- No turn timer was found anywhere in the 1v1 chunk (no countdown/deadline strings);
  progression is event-driven over realtime (below). Answers are submitted
  **one by one, immediately on select** (`Les réponses sont enregistrées
automatiquement.`), each `submit_single_answer` returning the grading for that
  question; the turn grades when the last question is answered.
- Live spectating: each client broadcasts `quiz_progress {answers,
currentQuestionIndex, lastResult}` on the battle channel; the attacker's screen
  shows `En direct : <username> répond` plus a read-only mirror of the defender's
  current question. Question reveal styling: correct option green
  (`correctOptionId`), wrong pick red (`submittedId`), the rest dimmed.
- `hard`-difficulty questions carry a `⭐ Difficile` badge (`Question i/n` header).
  Other difficulty values were not observed (**unknown**, likely `easy`/`medium`
  unbadged or absent).
- Realtime: private Supabase channel **`battle:<battleId`**, broadcast events
  `attack_submitted, defense_graded, deck_ready, forfeit, game_state_sync,
battle_updated, quiz_progress`. Push notifications route `battle_invite /
battle_accepted → /battle`, `battle_turn / battle_finished → /battle/<id>`
  (chunk-observed notification router; a `custom`-type `duel_id` routes to
  `/battle/duels/<duel_id>`, purpose **unknown**).

### 1.4 State shapes (observed, real payloads)

`game_state.players.<userId>`: `{maxHp, cardIds[3], currentHp,
usedCardIds[]}`. Example: maxHp 11243 vs 13984 and 21886 vs 24244 (= deck DEF sums).

`turnHistory[]` entry (all fields observed):
`{turn, attackerId, defenderId, attackCardId, attackCardName, atk, totalQuestions,
correctCount, allCorrect, damageDealt, defenderHpBefore, defenderHpAfter}`.

Real turns (battle `6281…`, challenger Spleenance vs opponent Wiki-Yugi):

| #   | Attacker | Card                             | ATK  | Q   | Correct | Damage |
| --- | -------- | -------------------------------- | ---- | --- | ------- | ------ |
| 1   | Opp      | Herbert Mullin                   | 4925 | 2   | 1       | 2463   |
| 2   | Chall    | Général Grievous                 | 6146 | 3   | 2       | 2049   |
| 3   | Opp      | Ugo Bienvenu                     | 6439 | 3   | 2       | 2146   |
| 4   | Chall    | Persona 6                        | 5177 | 3   | 3       | 0      |
| 5   | Opp      | Joseph d'Arimathie               | 6555 | 3   | 2       | 2185   |
| 6   | Chall    | Syndrome du personnage principal | 5876 | 3   | 3       | 0      |

### 1.5 Damage formula and rounding (observed, verified)

`damage = round(ATK × wrong / total)`, wrong = total − correct, capped at ATK.
Verified on 9 non-zero real turns, e.g. 4925×1/2=2462.5→**2463**,
6146/3=2048.67→**2049**, 8779/3=2926.33→**2926**, 7292/3=2430.67→**2431**
(standard round-half-up). Perfect defence (all correct) deals 0.

### 1.6 Endings, tiebreaks, result screen (observed)

- KO: a defender reaching 0 HP ends the battle immediately. Headlines: winner
  `K.O. ! — Votre adversaire n'a plus de PV`, loser `Plus de PV — Vous avez subi
trop de dégâts (…)`.
- No KO after 6 turns: `Victoire aux PV ! / Défaite aux PV — Toutes les cartes
d'attaque ont été jouées…` (seen live: `Vous aviez le plus de vie restante`,
  final HP 11935/13984 vs 4449/11243). Tiebreak order per help: remaining/max
  ratio → raw HP → last turn's defender wins a perfect tie.
- Result screen: trophy/frown icon, `Victoire ! / Défaite`, `vs <username>`,
  outcome detail line, `Bilan face-à-face` (myWins vs oppWins, **computed
  client-side** by querying Supabase `battles`: `select winner_id` where
  `status=completed` for the challenger/opponent pair), both `+X Wikibidous`
  amounts, `Défenses parfaites` (mine vs theirs =
  `turnHistory.filter(defenderId===me && allCorrect).length`; observed 2 vs 0),
  `6 tours joués`, buttons `Retour` / `Nouvelle bataille`.
- Rewards are **hardcoded client-side** (chunk-observed):
  `myReward = winnerId===me ? 50 : 10*!!winnerId` (same for opponent) —
  winner **+50**, loser **+10**, no winner (cancelled/draw) **0**. The battle API
  carries no reward fields. Whether the server credits exactly these amounts was
  not independently verified (**unknown**, but consistent with the one prior
  audit sample).

### 1.7 Questions: what is established (observed + inferred)

- Question object (client-rendered): `{id, prompt, options:[{id, text}],
difficulty}`. Multiple choice, single select; option count is server-decided and
  was not recoverable from the client (never hardcoded there) — **unknown**
  (plausibly 4, unverified).
- Generation is **server-side**: questions arrive inside `pendingAttack` after
  `submit_attack`; the client only renders. Quiz is about the **attack card's
  article** (help text + per-turn `attackCardName`). Count observed: **3 standard,
  occasionally 2** (one 2-question turn in two battles) — plausibly fewer
  generatable questions on short articles (**inferred**, unverified).
- `quizPayloads:[]` in completed battles: question payloads are **not retained**
  post-game. Generator implementation (templates vs LLM, distractor source,
  difficulty assignment, `hide_image`/`q_score` involvement) is **unknown** —
  nothing in the client describes it.

---

## 2. Group battles (`parties`)

Internally named **parties** (`/api/parties`, Supabase RPCs `*_party`, realtime
`party:<CODE>`, route `/battle/groupe/<code>`).

### 2.1 Entry and interface (observed)

- `/battle` modal `Bataille de groupe — De 3 à 300 joueurs sur les mêmes
questions.` → `Créer un groupe` (primary) + `0/3 groupes créés aujourd'hui` +
  `OU` + `Rejoindre avec un code`: 6-char uppercase input (`ABC123` placeholder,
  `maxlength=6`, wide tracking) + `Rejoindre` (disabled until complete).
- `POST /api/parties` creates the group (request observed in chunk; **never
  called** here — it would consume daily quota) → `{code}` → router push to
  `/battle/groupe/<code>`. `GET /api/parties` → `{party_quota}`.
- Bogus code shows `Aucun groupe avec ce code.` + `Retour aux batailles`.
- Lobby (chunk-observed strings): `Code du groupe` with copy button (`Copier le
code`), live `playerCount / 300` and proposal counts (`N carte(s)`), `Votre
carte` card-proposal panel, `Proposer une carte` button, host-only
  `Lancer la partie` (`Lancement…` while starting) vs guests'
  `En attente de l'hôte…`, `Quitter le groupe` for members, and the gate
  `Il faut au moins 3 joueurs pour lancer la partie.` Host status comes from the
  server (`isHost`); code copy uses `navigator.clipboard`.

### 2.2 Constants (observed, shared module `97700`)

| Constant                                  | Value                                                     |
| ----------------------------------------- | --------------------------------------------------------- |
| `PARTY_CODE_LENGTH`                       | 6                                                         |
| Code alphabet                             | `ABCDEFGHJKMNPQRSTVWXYZ23456789` (no ambiguous I/L/O/0/1) |
| `PARTY_MIN_PLAYERS` / `PARTY_MAX_PLAYERS` | 3 / 300                                                   |
| `PARTY_MAX_QUESTIONS`                     | 15                                                        |
| `PARTY_QUESTION_SECONDS`                  | 15 s                                                      |
| `PARTY_PROPOSAL_RARITIES`                 | `["R","SR","UR","L"]` (Rare and up)                       |
| `PARTY_CREATIONS_PER_DAY_PREMIUM`         | 10 (free quota observed as 3/day in UI)                   |

### 2.3 Lifecycle and server API (observed in chunk)

Supabase RPCs (exact names/args): `party_state {p_code}`, `join_party {p_code}`,
`propose_party_card {p_party, p_card}`, `start_party {p_party}`, `leave_party
{p_party}`, `submit_party_answer {p_party, p_idx, p_option}`, `party_rank_window
{p_party, p_around:2}`, `advance_party_if_due {p_party}`, plus
`POST /api/parties/<code>/generate` (question generation trigger; called by host
path and, as fallback, by joined clients with probability `3/playerCount`).

- **Lobby**: each member proposes **one Rare-or-higher collection card**
  (`Proposez une carte Rare ou plus de votre collection.`). `La partie tire 15
cartes au hasard parmi celles proposées — complétées par des cartes du
catalogue s'il en manque.` Card metadata is read from Supabase `cards` with the
  same field list as 1v1 (`id, wikipedia_title, wikipedia_url, image_url,
hide_image, category, q_score, rarity, atk, def, pageviews, lang, created_at`);
  the client's list mapping explicitly zeroes `q_score`/`pageviews`.
  Non-members hitting a live game see `Vous n'avez pas encore rejoint ce groupe`
  (lobby) or `Cette partie a déjà commencé.` Join of a full/started group and
  kick/expel flows were not reachable read-only (**unknown**; no kick strings in
  the client).
- **Launch**: host only, needs ≥3 players. Start broadcasts `started
{questionCount, endsAt, serverTime}`. Failure to generate yields
  `Partie annulée — Le groupe a été fermé ou les questions n'ont pas pu être
générées.`
- **Questions**: phase sequence over the private channel — `lobby → started →
question → reveal → … → waiting → finished / cancelled`. `La partie commence —
<Q> questions, <N> joueurs.` Every question is tied to one drawn card, shown
  small with `Proposée par <username>` (or catalogue card when topped up).
  All players answer the **same question simultaneously** within 15 s
  (`PARTY_QUESTION_SECONDS`, client ticks down from server `endsAt`; stragglers
  are advanced by `advance_party_if_due`: host calls it 150 ms after expiry,
  guests after 1200–2200 ms randomised — chunk-observed).
- **Reveal**: per question `{correctOptionId, counts{optionId:n},
answeredTotal, endsAt, isLast}`. Personal banner: `+X points` / `Raté` /
  `Pas de réponse`, with `La majorité s'est trompée !` (≥20-pt gain) and
  `Moins de 10 % des joueurs ont trouvé !` (≥30). `N réponse(s) · Question
suivante dans M s` (or `Classement final` when last).
- **End**: `Classement final — <N> joueur(s) · <Q> question(s)`, top-3 card,
  full scrollable ranking (`Classement · N joueurs`), personal `Votre place
#rank · score pts`. No Wikibidous/monetary reward strings exist anywhere in
  the group client — groups award **points and rank only** (observed absence).
- Realtime: `channel('party:<CODE>', {config:{private:true}})` with broadcast
  events `lobby, started, question, reveal, waiting, finished, cancelled`;
  rank windows are pulled (`party_rank_window`, ±2 around self).

### 2.4 Scoring (observed, exact)

Rules panel `Comment on marque des points` (full text, observed):

- `15 secondes par question, tout le monde répond en même temps.`
- `Bonne réponse : 10 pts`
- `Bonne réponse que la majorité n'a pas choisie : 20 pts`
- `Bonne réponse trouvée par moins de 10 % des joueurs : 30 pts`

Code (`partyPointsFor`, observed): wrong/no answer → 0; correct →
`10×correctCount < total ? 30 : 2×correctCount ≤ total ? 20 : 10`. I.e. strictly
fewer than 10 % correct → 30; at most half correct → 20 (majority missed or
tied); otherwise 10. Speed of answer plays **no** role (no time bonus strings or
fields anywhere in the client).

---

## 3. Shared backend notes (observed)

- Next.js on Vercel (`x-matched-path: /api/battles/[id]`, `Server: Vercel`),
  Supabase Postgres + Auth + Realtime (`*.supabase.co`, `wss://…/realtime/v1`).
  1v1 client reads tables directly: `cards` (field list above),
  `battles` (`select winner_id`, `status=eq.completed`, challenger/opponent pair
  filter). Group flow goes through RPCs (`party_*`) rather than direct table
  access. `profiles` (`select id,is_pro`) and push subscriptions
  (`/api/push/web-subscription`, events `battle_invite/accepted/turn/finished`)
  round out battle-adjacent traffic.
- Card stat pipeline (public landing page, observed): pageviews → rarity, article
  length → ATK, article quality → DEF; rarity multipliers C=.25 / PC=.4 / R=.6 /
  SR=.75 / UR=.9 / L=1 (public chunk `0.vqtut9-t0ep.js`, consistent with the live
  ATK/DEF magnitudes seen: 4k–9k ATK, 11k–24k deck HP).
- Shiny decks: `shinyCardIds {<userId>:[]}` travels with the battle payload;
  no battle-mechanical effect was visible in either client (**unknown**).

## 4. Follow-up findings: former unknowns (14 Oct 2026, read-only)

### 4.1 First attacker: solved statistically (observed)

First-attacker role across the account's 9 played battles (C = challenger first):

| Battle | I am | First | Winner           |
| ------ | ---- | ----- | ---------------- |
| 401a…  | C    | C     | opponent         |
| 5b76…  | O    | C     | challenger       |
| 6281…  | O    | O     | me (=opponent)   |
| 1d2b…  | C    | C     | opponent         |
| cbc7…  | C    | O     | me (=challenger) |
| 5b9c…  | C    | O     | opponent         |
| 38cd…  | O    | C     | challenger       |
| f92f…  | C    | O     | me (=challenger) |
| 991c…  | C    | O     | me (=challenger) |

4 challenger-first vs 5 opponent-first, no correlation with the viewer's role,
relative deck strength (checked both HP orderings — mixed), or eventual winner.
**Inference: the first attacker is effectively random (server coin-flip) or
depends on a hidden factor such as deck-submission order, which has no
client-visible timestamp.** Turns then strictly alternate; in KO-shortened games
the first attacker gets the extra attack (5-turn KO: attacks by C,O,C,O,C).

### 4.2 KO mechanics (observed, battle `5b76…`, 5-turn KO)

Decisive turn: ATK 7869, 1/3 correct → 7869×2/3 = **5246 recorded damage** against
4429 remaining HP → `defenderHpAfter: 0`. So **`damageDealt` is not clamped to
remaining HP in the record; HP is floored at 0.** Battle ends immediately:
loser `usedCardIds` length 2 (third card never attacks), winner untouched at
23801/23801. `turnNumber: 6` with 5 history entries.

### 4.3 Forfeit settlement (observed, battle `bb54…`)

Both decks were submitted (3 cards each), then the challenger forfeited before
the first attack. Resulting state: `status: "completed"`,
`winner_id: <non-forfeiter>`, **`game_state: null`, `player_hp: null`** — the
game state is never initialised (or is cleared) when no turn was played.
The result page renders a **minimal screen** instead of the full result:
`Bataille terminée — Vainqueur : ujj — Retour aux batailles` (no trophy, no
+50/+10 amounts, no head-to-head, no perfect defenses, no turn count).
**Unknown:** whether the server credits the ±50/10 coins on forfeit wins (the
client formula only needs `winnerId`, but the minimal screen displays nothing).
Forfeit wins **do** count in `Bilan face-à-face` — the H2H query counts every
completed row by `winner_id` regardless of turns played.
Mid-battle forfeit (turns already played, `game_state` present) was not
observable — no such battle exists in this history; the `forfeit` PATCH action
and `Abandonner et perdre la bataille ?` confirm dialog are chunk-observed.

### 4.4 Cancelled challenges (observed)

All 6 `Annulée` rows: no `game_state`, no decks in the list payload — cancellation
(`withdraw_invite` / `decline`) happens before both decks exist and leaves no
game residue. Statuses observed: `completed`, `cancelled` only.

### 4.5 Question counts: length hypothesis refuted (observed)

2-vs-3 distribution over 53 recorded turns: **13 two-question turns (~25%)**,
per-battle patterns `3,3,3,3,3,3` / `3,2,3,2,3` / `2,2,2,2,3,2` etc.
Article-length (fr.wikipedia `prop=info`) vs count:

| Card                | Bytes  | Questions |
| ------------------- | ------ | --------- |
| Mort aux cons       | 3 733  | 3         |
| Passeport israélien | 4 270  | 2         |
| Howa Type 20        | 5 025  | 2         |
| Huawei P9           | 2 720  | 2         |
| Diotime             | 11 493 | 2         |
| Herbert Mullin      | 12 719 | 2         |
| Signature           | 17 275 | 2         |
| Orfevre             | 20 695 | 2         |
| Berger australien   | 23 546 | 3         |
| Cergy               | 96 580 | 3         |

A 3.7 KB article yields 3 questions while a 20.7 KB one yields 2 — **question
count is not a function of article length.** Cause is server-side and remains
**unknown** (best guess: per-question generation fallbacks, unverified).

### 4.6 Option counts and generator internals: provably out of reach (unknown)

- Options-per-question appears in **no** client constant, no length check, no
  slice in either battle chunk or the shared constants module — it is purely
  server-decided, and with no live quiz in this account's history
  (`quizPayloads: []`, `pendingAttack: null` on every completed battle) there is
  no payload to count. A live battle would be required (deliberately not started:
  it would notify a real player).
- Generator boundaries (observed): 1v1 input = attack card at `submit_attack`
  time, output = `pendingAttack.questions[]`; group input = drawn proposed cards
  at `POST /api/parties/<code>/generate`, output = per-card questions shown with
  the card (`Proposée par <username>`) or catalogue fallback. Implementation
  (templates vs LLM, distractors, difficulty assignment, `hide_image`/`q_score`
  involvement), failure behaviour (the 1v1 client has **zero** error strings —
  failures can only surface as silent refetch), and prompt text are **unknown**.
- Only observed difficulty value: `"hard"` (⭐ Difficile badge); option object:
  `{id, text}`; result object: `{correctOptionId, submittedId}` (+ group
  `counts{optionId: n}`, `answeredTotal`).

### 4.7 Group edge cases: full server-error table (observed)

`partyErrorMessage` (shared module `97700`) enumerates every server rejection:

| Code                  | Message                                                     |
| --------------------- | ----------------------------------------------------------- |
| `party_not_found`     | Aucun groupe avec ce code.                                  |
| `party_locked`        | La partie a déjà commencé.                                  |
| `party_full`          | Ce groupe est complet (300 joueurs).                        |
| `party_not_open`      | Ce groupe n'accepte plus de changements.                    |
| `not_a_member`        | Vous n'êtes pas dans ce groupe.                             |
| `not_host`            | Seul l'hôte peut lancer la partie.                          |
| `card_rarity_too_low` | Seules les cartes Rare et plus peuvent être proposées.      |
| `card_not_owned`      | Vous ne possédez pas cette carte.                           |
| `question_closed`     | Trop tard pour cette question.                              |
| `no_questions`        | Aucune carte disponible pour lancer la partie.              |
| `not_enough_players*` | Il faut au moins 3 joueurs pour lancer la partie.           |
| `party_daily_limit*`  | Vous avez atteint votre limite de groupes pour aujourd'hui. |

Plus observed behaviours: non-member opening a live game sees `Vous n'avez pas
encore rejoint ce groupe.` (lobby) / `Cette partie a déjà commencé.`; late
answers are rejected (`question_closed`); advancement is host-led with guest
fallback (`advance_party_if_due`, host 150 ms / guests 1200–2200 ms after
`endsAt`); rank window pulls ±2 around self. No kick/expel strings exist in the
client. Host migration on host-leave is **unknown** (no strings, no RPC).

## 5. Remaining unknowns (not recoverable read-only)

1. Options-per-question count and generator implementation (need a live quiz;
   deliberately not started — it would notify a real player).
2. First-attacker determinant if not random (no deck-order timestamps exposed);
   deck-pick constraints beyond "3 cards".
3. Coin crediting on forfeit wins; mid-battle-forfeit rendering (no such battle
   in this history).
4. Group host migration; `duels/` subroute purpose; catalogue top-up selection.
5. Timeouts/disconnects: no 1v1 turn clock exists client-side; group expiry is
   server-driven (`endsAt` + `advance_party_if_due`); abandonment edge cases
   untested (deliberately — would have required live mutations against real players).
