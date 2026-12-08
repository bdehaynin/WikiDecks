# WikiMasters guilds — reference documentation

Reverse-engineered from the live site `https://www.wiki-masters.com/guild` on 14 October 2026
(deployment `dpl_5zgsghNovuPWzFyqKbherQkQCbwB`), authenticated read-only session.
The account leads the 13-member guild `L'école d'Athènes`, so leader views
(kick, transfer, edit) are visible in the client; **none were exercised**
(no invite sent, nobody kicked, nothing renamed, guild not left).

Method: observed UI text, official `GET /api/guilds/*` responses for the own
guild, and static analysis of the guild chunk `15_tdz_yhw03c.js` (69 KB) plus the
shared constants module. Labels: **observed** (UI/payload/chunk string),
**inferred** (best reading of client code), **unknown** (server-side).

---

## 1. Screen disposition (`/guild`)

Persistent header card: guild **name** + `Modifier` button (leader), **description**,
`13 membres` count + `+ Inviter` button, then 4 tabs:
**Accueil · Chat · Membres (N) · Classement**. Deep links: `/guild?tab=home|chat|leaderboard`.

- **Accueil** (scrollable home): `Semaine en cours` panel (score, `Reset 4 j 9 h`
  countdown, guild/you splits per point source — §4), `Liste de souhaits` card wall
  (§3: `Ma demande` + `Modifier/Retirer`, others with donor ATK/DEF figures and
  `Bordure verte = tu peux donner` hint), `Activité récente` feed
  (`A → B · Card +500 IP · relative date`).
- **Chat**: mixed feed, date-grouped: join events (`X a rejoint la guilde.
Dites bonjour !`), gift events (`X a offert « Card » à Y (+N IP)`), free
  messages with time (`23:58`), composer with `Envoyer` button.
- **Membres**: member rows (avatar, name, role, join date, friend state, per-row
  Message button) with leader-only actions per row (`Transférer le rôle de chef`,
  `Expulser de la guilde`, both with `confirm()` dialogs); footer admin panel:
  `Transférez le rôle de chef à un membre avant de quitter, ou dissolvez la
guilde en partant seul.` + red `Quitter la guilde` (`Départ…` while leaving).
  (List rows render from `GET /api/guilds/members?limit=50&offset=`; only the
  admin footer was captured in the snapshot — row fields come from the API shape
  below.)
- **Classement**: `Classement hebdomadaire des guildes. Réinitialisation chaque
lundi (UTC).` + `Comment ça marche ?` rules dialog (§4); ranked rows when the
  guild scores, else `Aucune guilde n'a encore marqué de points cette semaine.`
- **No-guild view** (chunk-observed, not rendered here): `Guildes — Créez une
guilde ou attendez l'invitation d'un ami` with create form + invitation panel
  `Invitation de guilde — Vous avez été invité à rejoindre <name>` (§2).

## 2. Membership systems

### 2.1 Roles (observed)

`GET /api/guilds/members` → `members[]`: `{id, guild_id, user_id, role,
joined_at, profile{id, username, avatar_url, avatar_pos_x/y}, is_friend,
is_pending_friend, is_self}`. Roles seen: **`leader` / `member`** (no officer
rank anywhere in the client). Exactly the observed account holds `leader`.
Leader-only capabilities (buttons + endpoints): edit name/description
(`Modifier la guilde` → `PATCH /api/guilds`), `transfer-leadership {user_id}`
(amber row button, `Transférer le rôle de chef`), `kick {user_id}` (red row
button, `Expulser ${username} de la guilde ?` confirm). Leaving as leader
requires transferring first **unless alone** — leaving solo dissolves the guild.
`POST /api/guilds/leave` has a `Êtes-vous sûr de vouloir quitter la guilde ?`
confirm and clears all local guild state on success.

### 2.2 Creation (chunk-observed)

`POST /api/guilds {name, description}`. Constraints enforced in the form:
**name ≤ 30 chars** (placeholder `Les Conquérants`), **description optional ≤
200 chars** (placeholder `Décrivez votre guilde…`), `Enregistrer`
(`Enregistrement…` while saving). Server-side uniqueness/cost rules unknown.

### 2.3 Invitations: two paths (observed + chunk-observed)

1. **In-app invite** (leader): `+ Inviter` → `Inviter des amis` modal listing
   friends (empty state: `Aucun ami à inviter — Ajoutez des amis depuis la page
Amis`) → `POST /api/guilds/invite {user_id}` per friend. Push type
   `guild_invite` routes to `/guild` (notification router, observed).
2. **Invite link**: `/guild?invite=<guildId>&name=<guildName>` opens the
   invitation panel (`Vous avez été invité à rejoindre`) → accept calls
   `POST /api/guilds/join {guild_id}`, then the URL is cleaned to `/guild`
   (`router.replace`) and home refetched. Declining/dismissing just clears the
   panel. Whether invite links expire or are single-use is **unknown**.

## 3. Wishlist and donations — the gift economy (observed)

- **Requesting:** `PUT /api/guilds/wishlist {card_id}` sets `Ma demande`
  (failure: `Impossible d'enregistrer la demande`); `DELETE
/api/guilds/wishlist` clears it (`Retirer la demande`). One active request per
  member (**inferred** — single `my_wishlist` slot in the home payload).
- **Giving:** each entry carries `is_self, can_donate, owned_copy_ids[],
recipient_received_today, created_at`. Donatable entries get a green ring
  (`Bordure verte = tu peux donner`); donating posts
  `POST /api/guilds/wishlist/donate {wishlist_id, user_card_id}` using the
  donor's **first owned copy** (`owned_copy_ids[0]`), i.e. you can only give a
  card you own a spare of (**inferred** from `can_donate` + copy selection).
  A recipient already served today is labelled `<name> · reçu aujourd'hui`
  (**one received donation per member per day**, inferred).
- **Reward:** every gift emits a chat/feed event and grants **Influence
  prolétarienne (IP)** by gifted rarity — exact map (chunk-observed):
  **C 100 · PC 200 · R 300 · SR 500 · UR 1000 · L 2000** — verified against live
  events (`Billig +500`, `TimeSplitters +300`, `Mucormycose +300`,
  `Californian spangled +200`, `Slayers Online +200`). IP feeds the weekly
  leaderboard (§4) and the guild's `karma_this_week`; home also exposes
  `karma_kominterne` (lifetime karma, **inferred** from naming),
  `donations_this_week` (gift count), and `weekly_karma_donors` (top-5 donor
  chips shown under the Influence panel).

## 4. Weekly leaderboard (observed — full rules from help dialog)

`GET /api/guilds/leaderboard` → `{entries[], week_start (Monday 00:00 UTC),
week_end, reset_in_ms, refreshed_at, user_guild_id}`; home shows the live
countdown (`Reset 4 j 9 h`). `Classement des guildes` rules (full text,
observed):

- `Chaque semaine, les guildes s'affrontent sur l'activité cumulée de leurs
membres. Le classement se réinitialise chaque lundi à minuit (UTC).`
- `Comment gagner des points — Combats : 500 points par combat gagné contre un
autre joueur. Enchères : 1 point par wikibidou gagné lors d'une vente aux
enchères. Influence prolétarienne : points selon la rareté de la carte offerte
sur la liste de souhaits (ex. C = 100 pts).`
- `Le score de la guilde est la somme de l'activité de tous ses membres
éligibles sur la semaine en cours.` Client math (observed):
  battles-part × 500 + auction-wb-part × 1 + IP-part.
- `Récompenses (lundi) — 1er : 100 wb par membre · 2e : 50 wb par membre ·
3e : 25 wb par membre.`
- `Les membres sanctionnés ne contribuent pas au score de leur guilde. Le
classement est mis à jour toutes les 5 minutes.`
- The Accueil panel mirrors this per category with guild vs `Toi` splits
  (`0 pts (0 combat gagné)`, `250 pts (250 wb vendus)` …) and French-pluralised
  unit labels (`combat(s) gagné(s)`, `wb vendu(s)`, `carte(s) offerte(s)`).

## 5. Chat and realtime (observed)

- Read: `GET /api/guilds/chat` (`cache: no-store`); send: `POST /api/guilds/chat
{content}` with spinner `Envoyer`. Message length limits: none found in the
  client (**unknown**, server-enforced if at all).
- Live updates are **Supabase postgres_changes**, not polling:
  `guild-chat:<guildId>` subscribes to `INSERT` on `guild_messages`
  (sender profiles resolved from a local member cache), and
  `guild-members:<guildId>` subscribes to `*` on `guild_members`
  (INSERT bumps the count, DELETE decrements). No typing indicators or
  read receipts in the client.

## 6. Interactions between systems

- **Battles → guilds:** each duel win adds 500 to the weekly guild score
  (via the winner's contribution); perfect defenses / H2H stay battle-local.
- **Market → guilds:** each wikibidou earned as a seller adds 1 pt (the home
  panel's `Ventes aux enchères` split reads the same auction data).
- **Guild → collection:** wishlist donations move actual card copies between
  members (first owned copy), gated by ownership and the daily-receive flag.
- **Guild → battles/parties:** no shared mechanics observed (no guild-only
  battle mode; `is_friend`/`is_pending_friend` on members shortcuts friend +
  message + battle-challenge flows).
- **Sanctions → guilds:** sanctioned members are excluded from scoring
  (per rules); the sanction banner system lives outside the guild chunk
  (`/api/sanctions/`, observed in the shared chunk).
- **ZEvent (charity):** time-boxed overlay (`zevent-2026`, 5–6 Sept 2026 window,
  hardcoded streamer guilds e.g. ANYME CLAN/Anyme023, Crazytown/Mastu,
  HctuTeam/Hctuan) with `GET /api/guilds/zevent-standings` and a dismissable
  announcement (`wm-zevent-announcement-dismissed`). Past event at inspection
  time; current-edition mechanics **unknown**.

## 7. API inventory (all chunk-observed)

| Method + route                                                       | Purpose                                                |
| -------------------------------------------------------------------- | ------------------------------------------------------ |
| `GET /api/guilds/home`                                               | Header, weekly panel, wishlist, activity, karma fields |
| `GET /api/guilds/members?limit=&offset=` (+ `?ids_only=1`)           | Member roster / id set                                 |
| `GET /api/guilds/leaderboard`                                        | Global weekly board + week window                      |
| `GET /api/guilds/chat` / `POST /api/guilds/chat {content}`           | Read / send chat                                       |
| `POST /api/guilds {name, description}`                               | Create guild                                           |
| `PATCH /api/guilds`                                                  | Edit name/description (leader)                         |
| `POST /api/guilds/join {guild_id}`                                   | Accept invite-link                                     |
| `POST /api/guilds/invite {user_id}`                                  | Invite a friend (leader)                               |
| `POST /api/guilds/leave`                                             | Leave (dissolves if last)                              |
| `POST /api/guilds/transfer-leadership {user_id}`                     | Pass leader role                                       |
| `POST /api/guilds/kick {user_id}`                                    | Expel member (leader, confirmed)                       |
| `PUT /api/guilds/wishlist {card_id}` / `DELETE /api/guilds/wishlist` | Set / clear my request                                 |
| `POST /api/guilds/wishlist/donate {wishlist_id, user_card_id}`       | Give a copy                                            |
| `GET /api/guilds/zevent-standings`                                   | Charity-event board                                    |

## 8. Follow-up findings: former unknowns (14 Oct 2026, read-only)

### 8.1 Non-leader invite rights: any member can invite (inferred)

The `+ Inviter` header button renders **unconditionally** — unlike edit
(`rp && …`), kick/transfer row buttons (`rp && !is_self && role === "member"`)
and the transfer-before-quit hint (`role === "leader" && …`), it has no
leader gate in the render path (`rp = my role === "leader"`). The invite modal
(`Inviter des amis`, friend list, `Aucun ami à inviter` empty state) is equally
ungated; only the server (`POST /api/guilds/invite`) could refuse. **Inference:
any member may invite friends; leadership is required only for edit, kick,
transfer and dissolve-by-leaving.**

### 8.2 Giving caps: recipient-side only (observed)

Full wishlist rules (chunk-observed explainer): `Ajoutez une carte à la liste
de souhaits de la guilde (une seule à la fois).` + `Chaque membre peut demander
une carte du catalogue. Si un camarade la possède, il peut vous l'offrir
gratuitement. Chaque membre ne peut recevoir qu'une carte par jour
(minuit UTC).` Caps established: **one active request per member, one received
gift per member per day (UTC)** (`reçu aujourd'hui` label,
`recipient_received_today` flag). **No donor-side daily cap exists in the
client**, and live activity shows Spleenance giving **two gifts on the same day**
(29 Sept: `Slayers Online +200`, `Californian spangled +200`) — a donor cap, if
any, exceeds 2/day. Donor-side gates are ownership (spare copy,
`owned_copy_ids[0]` donated) plus recipient eligibility.

### 8.3 Karma model clarified (observed)

IP explainer: `Solidarité entre camarades de guilde — gagnée quand un membre
offre une carte de la liste de souhaits. Compte en points de classement
hebdomadaire.` + `Les points IP comptent dans le score hebdomadaire de la
guilde, au même titre que les combats et les enchères.` Donor board shows
**weekly karma only** (`Total cumulé à vie (hors classement) ; le classement
des donateurs ne compte que la semaine en cours.`) with top-5 chips
(`weekly_karma_donors`). So: `karma_this_week` = weekly IP = leaderboard
`score_ip`; `karma_kominterne` = lifetime IP total (display only).

### 8.4 Chat limits: 1000 chars, no client moderation (observed)

Composer: `Message à la guilde…`, **`maxLength: 1000`**, Enter sends
(Shift+Enter newline), send disabled while blank/sending. **Zero moderation
strings** anywhere in the guild client (no report, delete, mute, ban) — no
member-facing moderation tools; any server moderation is unobservable here.

### 8.5 Genuinely unobservable (negative evidence)

Searched the full 69 KB guild chunk plus shared chunks for every plausible
string (caps, costs, levels, premium gates, full/complete, expiry, validity,
payout/distribution, history/season):

- **Size cap:** no constant, no `N / MAX` display, no full-guild error string.
  Largest guild seen: 13 members. Cap is server-side only — **unknown**.
- **Creation gates:** no cost, level, or PRO requirement strings; only name ≤30
  - description ≤200 validation. One-guild-at-a-time is structural (create view
    renders only when guildless). Server rejections **unknown**.
- **Invite expiry:** no duration/validity/single-use strings; links carry the raw
  guild id (`/guild?invite=<id>&name=`). **Unknown.**
- **Payout execution:** no distribution mechanics, history, or past-season data
  in the client (leaderboard payload is current-week only). Monday crediting is
  server-side — **unknown**.
