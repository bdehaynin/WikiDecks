# WikiMasters settings — reference documentation

Reverse-engineered from `https://www.wiki-masters.com/settings` on 14 October 2026
(deployment `dpl_5zgsghNovuPWzFyqKbherQkQCbwB`), authenticated read-only session.
**Nothing was changed**: no toggle flipped, no text saved, no purchase started,
no account action taken. Findings come from observed UI text, the settings chunk
`04-p_~f1yoh4w.js` (26.5 KB), the theme/push module in `0urh19y7ga1im.js`, and
official read-only responses. Labels: **observed**, **inferred**, **unknown**.

Section order follows the page top to bottom.

## 0. Persistence model (observed)

Two stores, no mixing: **device-local** (`localStorage`: sound, theme) applies
instantly and never touches the server; **account-side** (`profiles` row via
Supabase direct update, or `/api/*` for money/identity) applies everywhere with
optimistic UI + rollback and a `Session expirée` path. Push uses
`/api/push/web-subscription`.

## 1. Son — pack-opening sound effects (device-local)

- UI: `Sons activés / Sons désactivés` + `Effets sonores à l'ouverture des paquets`.
- Mechanics (observed): WebAudio registry with per-sound volumes —
  `pack-rip` (/audio/pack-rip.mp3, .5), `card-flip` (.35), `legendary-reveal`
  (.45). Guarded playback (drops late arrivals >250 ms unless `allowLate`),
  unlock-on-first-gesture (`unlockSounds`), `stopSound`, preloading.
- Persistence: `localStorage["wiki-masters-sound"] = "on"|"off"`, **default on**
  (anything other than `"off"` counts as on). Disabling stops in-flight sounds.
- Interactions: pack opening only; no battle/chat/market sounds exist in the registry.

## 2. Informations du compte — email + username (account-side)

- Email shown read-only (`youpigentil@gmail.com`); no change flow in settings.
- Username: `Nom d'utilisateur` field + `Sauvegarder` (`Sauvegarde…` while saving).
  Validation chain (observed, all client-enforced then server-rechecked):
  3–24 chars, no `@` (`Le symbole « @ » n'est pas autorisé ici…`), live
  availability via `GET /api/auth/username-available?u=&self=1`
  (`available | taken | blocked | error`; blocked-word message:
  `Ce nom contient un mot qui n'est pas autorisé.`), and a **7-day change
  cooldown** — client (`isUsernameChangeOnCooldown`: < 604 800 000 ms since
  `username_changed_at`, shows next date via `nextUsernameChangeAllowedAt`) and
  server (`USERNAME_CHANGE_COOLDOWN` error → `Vous ne pouvez changer de nom
  d'utilisateur qu'une fois par semaine. Prochaine modification possible le
  <date>.`). Save = direct `profiles.update({username})`.
- Interactions: username propagates to battles, guilds, chat, rankings,
  leaderboards (single identity everywhere); cooldown state lives on the profile
  row (`username_changed_at`).

## 3. WikiMasters PRO — subscription (Stripe + App Store)

- Displayed benefits (observed): `Paquets plus vite — un nouveau paquet toutes
  les 3 minutes au lieu de 10` · `Pack PRO chaque jour — 15 cartes de rareté ++,
  gratuit une fois par jour` · `Plus de défis — jusqu'à 20 batailles par jour au
  lieu de 3` (matches `BATTLE_CHALLENGES_PER_DAY_PREMIUM = 20`) · `Plus
  d'enchères — 10 enchères actives au lieu de 5` · `Vue du marché — historique
  des ventes, graphique de prix et stats par rareté`. Price: `9,99 $ CAD / mois
  — facturé par Stripe, annulation depuis le portail client.`
- Mechanics (observed): `S'abonner au PRO` → `POST /api/checkout {kind:"pro"}`
  → Stripe URL redirect (`Impossible de démarrer l'abonnement` on failure);
  existing subscribers manage via `POST /api/billing/portal` → Stripe customer
  portal redirect. Native path: App Store purchase with `/api/iap/verify`
  receipt check (separate chunk) and an App-Store-specific cancel note.
  The settings panel also tracks PRO daily-pack state
  (`proDailyEligible/proDailyClaimed/proOpening`).
- Interactions: PRO flags gate server-side quotas (pack timer, daily pack,
  challenge limit, auction slots, market analytics); `is_pro` also changes the
  delete-account confirm text (§9). Enforcement itself is server-side
  (**unknown** beyond the displayed limits).

## 4. Acheter des WikiBidous — coin packs (Stripe)

- Offers observed: `2 500 WB — 4,99 $` (`kind: "wb_2500"`), `5 000 WB —
  8,99 $`, each `WikiBidous à dépenser sur le marché`; note: `Les achats sont
  non-remboursables.` Flow: per-pack button → `POST /api/checkout {kind}` →
  Stripe; return deep-link `?wb_purchase=success|cancelled` → banner `Achat
  réussi ! Vos WikiBidous ont été crédités.` (auto-clears after 5 s).
- Interactions: WB spend at market auctions; earn paths seen elsewhere
  (battles +50/+10, achievements, guild Monday payouts). Server crediting
  **unknown** beyond the success banner.

## 5. Communauté — Discord (external link)

- `Rejoins le serveur Discord pour les actus du jeu, l'entraide et les échanges
  avec les autres joueurs.` + `Rejoindre Discord`. Plain outbound link; no
  account linking observed.

## 6. Notifications — web push (device + account)

- States (observed): `unsupported` (section hidden), `denied`/`bloqué` (the
  observed `Les notifications sont bloquées… Autorisez-les dans les réglages…`
  guidance), `enabled` (toggle to disable via `disableWebPush`), plus an
  `Installer l'application` PWA-install button in the installable-but-unsubscribed
  state. Toggle errors: `Impossible de modifier les notifications pour le moment.`
- Mechanics: `enableWebPush/disableWebPush`, `getWebPushState`,
  `registerServiceWorker`, `syncWebPushSubscription` (endpoint POSTed with a
  3 s timeout, failures swallowed), `detachWebPushBeforeSignOut` on logout
  (push subscription is detached before sign-out so a signed-out device gets
  nothing). Server: `/api/push/web-subscription`.
- Interactions: battle/guild/market/account events from the notification router
  (`battle_invite/turn/finished`, `guild_invite`, `marketplace_outbid/won/sold`,
  …) only reach devices with an active subscription.

## 7. Contenu sensible — blur + blocked words (account-side)

- Master switch: `role="switch"` reading `Images sensibles visibles /
  floutées` + `Floute les images de cartes signalées comme inappropriées par
  les joueurs.` Persists via direct `profiles.update({hide_sensitive})`
  (optimistic flip, rollback + `Impossible d'enregistrer ce réglage.` on error).
- `Mots bloqués`: `Floute aussi les cartes dont le titre, la catégorie ou le
  résumé contient l'un de ces mots. Actif uniquement quand le floutage est
  activé.` Add box (`Ajouter un mot`, `Aucun mot bloqué.` empty state). Rules
  (observed): unicode-aware split on non-letters/digits, **≤40 chars/word**
  (`Un mot ne peut pas dépasser 40 caractères.`), normalised comparison
  (`normaliser`, so accents/case fold), dedupe messages, **max 200 words**
  (`Maximum 200 mots.`). Persists via direct
  `profiles.update({ban_words})` (`Impossible d'enregistrer la liste.` on error).
- Interactions: consumers read `hide_image`/`hide_sensitive`/`ban_words` from
  the profile/card payloads — card art (`useSensitiveAvatar`: blur-8px +
  1.25× zoom), avatars, battle card fetches (`hide_image` is a selected card
  field). Player-report pipeline that flags cards as sensitive is **unknown**
  (only its output is consumed here).

## 8. Compte & Apparence (mixed)

- `Membre depuis 24 septembre 2026` (profile `created_at`, display only).
- Theme: `Mode sombre / Mode clair` + `Passer en mode clair/sombre`, switch
  `Changer le thème`. Device-local: `localStorage["wiki-masters-theme"]`,
  applied as `<html class="light">` toggle — **dark is the default**, light is
  opt-in. Purely cosmetic; no system interaction.
- `Déconnexion`: detaches push, Supabase `signOut`, routes to `/signup`.

## 9. Zone dangereuse — delete account (account-side, destructive)

- Copy: `Supprimer définitivement votre compte et retirer toutes vos cartes du
  jeu.` + `Supprimer mon compte`. Flow (observed, not executed):
  `window.confirm` — PRO variant adds `…et annulera votre abonnement Pro.`
  (`Supprimer votre compte définitivement ? Cette action est irréversible…`) →
  `DELETE /api/account` → App Store subscribers get an extra alert (cancel
  separately in iOS Settings) → sign-out → `/signup`.
  (`Impossible de supprimer le compte.` on failure.)
- Interactions: deletes profile + all cards server-side; guild leadership,
  active auctions/battles and PRO billing edge cases are server-side
  (**unknown** — the client only warns about cards + PRO).

## 10. Remaining unknowns (not recoverable read-only)

1. Server enforcement details (PRO quota checks, WB crediting, username
   server rules beyond the cooldown error, delete-account cascade).
2. Who can flag a card sensitive and at what threshold (only `hide_image` /
   `hide_sensitive` outputs are visible).
3. Push payload contents and quiet hours, if any (only subscription mechanics
   are client-side).
