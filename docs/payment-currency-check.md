# Production billing and storefront currency check

Checked October 14, 2026.

## Production evidence

- Vercel reports `wiki-decks.com` Ready on production deployment `dpl_HUgaGVs3NdhgRS4eQJav6P8hi9aK`, main commit `b6d566b7a5949851667fe3777684931dccb70a86`.
- The live WikiDecks Stripe account has its production webhook enabled at `https://wiki-decks.com/api/stripe/webhook`, subscribed to Checkout completion/asynchronous success, subscription changes and invoice payment events.
- Production rejects a missing signature with HTTP 400 and an invalid signature with HTTP 400. The invalid-signature path initializes the Stripe client and reads the signing secret before validation, establishing that the deployment has a live-mode key and signing secret configured. These checks do not establish that the key is authorized by Stripe or that the secret matches the live endpoint.
- Live Checkout Session listing is empty, and a search for successful live PaymentIntents is empty. No live payment was submitted.

Production payment acceptance remains unconfirmed end to end. A signed-in live checkout, successful payment, verified webhook delivery, database fulfillment, and subscription renewal still need acceptance evidence. Earlier sandbox localization checks are documented in audit-progress.md.

## Sandbox evidence rechecked October 14

Stripe's sandbox API independently confirms two completed, paid Checkout
Sessions: the USD 2.49 coin purchase
`cs_test_a1J7GAI3YYDXKuXnFPHiFekbiuXpnAP0nlQqcp1K82VYOFIt7GtWwaU9GX`
and USD 7.99 PRO subscription
`cs_test_a1A2kjL9H6fHUanMagYBsmgnH6VcF1Qg7rfltgmNDv4dBJ7QDcyrokHTfl`.
Both have matching `checkout.session.completed` events. Their historical
fulfillment and duplicate protection were recorded in audit-infrastructure.md.

A fresh integration replay exercised the current, unmodified webhook route
against the verified isolated Preview database endpoint. It used the recorded
coin event `evt_1UQ6qAK8E1nzxovcHwOM6GfX`, the real Stripe SDK's signature
verification, a process-local signing secret, and a disposable fixture user:

- Invalid signature and live-mode event on Preview: HTTP 400, no credit.
- Simulated unpaid Checkout completion: HTTP 200, no credit or purchase row.
- Recorded paid coin event: HTTP 200, exactly 1,000 coins and one USD 249-cent purchase row.
- Five concurrent duplicate deliveries: all HTTP 200, still one credit/purchase.
- Simulated asynchronous success after the unpaid event: one credit; another delivery added nothing.
- Cleanup verified the exact temporary user and its purchase rows were removed.

This replay made no Stripe API calls and submitted no fresh checkout or real
payment. Test inputs were re-signed locally; it does not prove Stripe's remote
delivery, the saved Preview signing secret, or browser login/checkout. Vercel
returns no value for its write-only sensitive test key. The sandbox Preview
webhook destination remains disabled and Vercel protects that deployment.
Automatic Stripe-to-Preview delivery therefore remains an acceptance gap.
Live account requirements, card-network behavior and bank payouts cannot be
confirmed by these sandbox checks.

## Currency display implementation

PRO, WikiCoin bundles, booster recharge, settings and cash cosmetics now share display formatting. Country detection uses Vercel's country header when available, then an explicit browser locale region. A saved device preference overrides detection. Unsupported currencies and unavailable/stale rate data fall back to USD.

Exchange rates come from the ECB daily reference feed, cached server-side for one hour and rejected after seven days. EUR reference rates are normalized to USD. Location-specific responses are private and not cached by shared proxies. Only a currency code and rates reach the browser; no extra geolocation service is called.

Converted prices carry an approximation symbol and the ISO currency code. Purchase screens explain that these are estimates, while Stripe calculates the final quote and conversion fee at checkout. Display selection does not force Stripe's payment currency. Base USD prices, payment metadata and fulfillment amounts remain unchanged.

This implementation is local until deployed.

Validation: 67 targeted tests pass across currency formatting/provider/API,
Stripe configuration, Checkout, webhook fulfillment, subscription checkout,
cosmetic purchases and booster purchase displays. The changed files pass
ESLint. TypeScript checking passes. Initial test/build attempts encountered
sandbox temporary-directory/output permissions; tests pass with a workspace
temporary directory, and the optimized production build passes outside the sandbox.
