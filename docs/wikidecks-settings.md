# Wikidecks settings

`/settings` follows the section order and behavior in
the local WikiMasters settings reference: sound, identity, PRO,
coin offers, community, notifications, sensitive content, appearance/session,
and the danger zone. Wikidecks' existing cosmetics remain available.

Sound defaults on and theme defaults dark. Both are device-local. Muting stops
active pack sounds and background music immediately. The existing synthesized
WAV assets remain in use; pack-rip, flip and legendary volumes are 0.5/0.35/0.45.

Usernames allow 3–24 letters/digits/underscores/hyphens, reject `@` and reserved
staff identities, and have debounced availability checks. Additional reserved
identities can be set with `USERNAME_BLOCKED_WORDS`. Saves enforce seven days
between changes under a user-row lock. A case-folded unique database index
prevents concurrent case-only duplicates. Existing case-only duplicates must
be reconciled before applying the migration; no existing name is silently
changed. The session refreshes after a rename; battle/group views also resolve
current account names rather than relying on snapshots.

Sensitive-image blurring and blocked words persist on the account and sync on
login, including pages that never visit Settings. The device mirror updates
mounted cards immediately. Words split on Unicode non-letter/digit separators,
normalize accents/case, deduplicate, and enforce 40 characters/word and 200
words. Matching uses whole words across titles, categories and summaries.
Cards, card avatars and battle artwork honor these preferences. Failed writes
roll back optimistic state and show the server error. Signing out clears the
account content preferences from the device mirror.

Privacy (added 15 Dec 2026) has two account switches, both on by default:
`allowStrangerMessages` and `allowStrangerChallenges`. When one is off, only
accepted friends can start a direct conversation or send a 1v1 challenge; a
player the owner already wrote to can still reply. `contactAllowed` in
`src/lib/server/social.ts` enforces both on the server (messages API and
`challengeFriend`), and the public profile shows Message / Challenge buttons
only when they would be accepted. Bots and the house account never take
messages or challenges. Trades are not affected.

Settings has direct PRO subscription/portal controls and the existing two coin
offers, using Wikidecks' existing USD catalogue and webhook
fulfillment. Settings-originated checkouts return to Settings; a reused PRO
checkout retains its original frozen return URL. The return banner never
claims that coins were credited just because a URL parameter was present.
The existing PRO daily-pack component supplies claim/cooldown/opening behavior.

## Web Push

Push is opt-in per browser/device and stored per account. Unsupported browsers
hide the section; denied permission shows browser-settings guidance. A browser
permission alone is not treated as an enabled subscription. The PWA install
guide is available from the notification section. Login syncs existing browser
subscriptions without requesting permission. Both settings and sidebar sign-out
detach the subscription and unsubscribe the device before signing out.

Configure deployment secrets before enabling push:

```sh
node --import tsx scripts/generate-web-push-keys.ts
```

Store its public/private values as `WEB_PUSH_PUBLIC_KEY` and
`WEB_PUSH_PRIVATE_KEY`; set `WEB_PUSH_SUBJECT` to a contact `mailto:` or HTTPS
URI. Never commit the private key. Missing/invalid keys show an unconfigured
state. Delivery uses Node's crypto/fetch with [RFC 8291 encryption](https://www.rfc-editor.org/rfc/rfc8291)
and [RFC 8292 VAPID](https://www.rfc-editor.org/rfc/rfc8292), tested against the
published encryption vector. No added npm dependency is required.

`/api/push/web-subscription` authenticates all reads/writes, restricts outbound
endpoints to browser push services, caps devices at ten, and only detaches the
current account's endpoint. Expired subscriptions (404/410) are removed. Game
and market transactions remain successful if push delivery fails.

Delivery hooks cover battle invites/updates, outbids, and
settled auction wins/sales. Notifications open same-origin application pages.
Existing in-app bell notifications remain available without push. No production
subscription was created and no real player notification was sent during work.

## Account deletion and platform differences

Email stays read-only. Wikidecks retains its exact-username deletion confirmation
and requires cancelling a live PRO subscription in the billing portal before
deletion. Unlike the reference's advertised auto-cancellation, deletion cannot
silently leave an ongoing Stripe subscription billing. The existing account
cascade removes owned data. Native App Store billing is not present in this web
application; the existing Stripe flows are retained.

## Migration and verification

Apply `20261014150000_reference_settings` through `npm run db:deploy` before
running this version, then regenerate Prisma. Unit/component checks cover
normalization, limits, rollback, availability, cooldown, cross-component
preferences, encrypted push, subscription ownership and logout detachment.

For real database checks, use an isolated disposable branch:

```sh
SETTINGS_TEST_DATABASE_URL='…' npx vitest run src/lib/server/settings.integration.test.ts
```

These opt-in tests create uniquely named synthetic users, verify concurrent
username claims and preference round-trips, and attach/detach a synthetic
endpoint without sending a notification. They are skipped by the normal suite.
