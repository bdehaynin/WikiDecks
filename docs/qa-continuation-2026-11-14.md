# WikiDecks QA continuation — 14 November 2026

## Exact source and Preview

- Repository: `bdehaynin/WikiDecks`.
- Refreshed Production/main was verified through GitHub at
  `6bb2363ae2f52c1a5c39facfc060299bc9d3502e`.
- This browser pass used the QA branch
  `codex/comprehensive-qa-2026-11-12`, Preview commit
  `ff11a24cc8b3360f65afa179c79edf57220e168c`, deployment
  `dpl_92XY3wAvZJxZeNvFdUFet3Qry6T1`, status Ready. The branch changes for
  this pass are documentation only. Production was not changed.
- A local `git fetch origin main` could not update `.git/FETCH_HEAD` because
  that path is read-only in this workspace; latest main and the deployment
  were checked through the connected GitHub and Vercel sources.

## Browser observations

Native Google Chrome opened the exact Preview. The application was signed out.

| Route / area | Observation | Result and boundary |
| --- | --- | --- |
| `/login` | Login panel appeared over the public landing view. | Read-only inspection. No account was selected or credentials entered. Chrome autofill choices were not the disposable QA accounts. |
| `/register` | Resolved to the landing view with the create-account panel (`/?auth=register`). | Form inspected only. No account was created; deployed Turnstile was not attempted. |
| `/duels` | Resolved to the signed-out landing/registration gate. | No authenticated duel state or multiplayer interaction was accessible. |
| `/dev/pack-3d` | Resolved to the signed-out landing/registration gate. | The protected/demo route was not tested while authenticated. |
| Desktop login layout | At about 1429 × 812, the marketing panel and account card were visible. | A separate desktop notification covered part of the lower-right corner in the captured state; it was not attributed to the site. |
| Catalog search | Searching `Albert` returned 6,542 matches. Selecting Rare narrowed this to 196. | Search and rarity filter responded. |
| Catalog paging | The filtered list initially showed 60 cards; “Show more” advanced it to 120, then 180. | Pagination worked on the public catalog. |
| 320 × 601 mobile catalog | Filter chips wrapped; the default Medium view showed three card columns. Switching to Large showed two columns. Opening a card showed its rarity, sign-in prompt and Wikipedia article link. | No horizontal page overflow was visible. The detail dialog fit; the article-link arrow wrapped to a second line. Large view was more legible at this width. |
| 568 × 320 landscape catalog | The header, wrapped filter controls and top card rows fit the emulated viewport. | No obvious horizontal clipping in this snapshot; the rest of the page required vertical scrolling. |
| Native colors | Dark Reader was temporarily disabled for visual inspection, then restored to its prior active state for this Preview. | App colors and card titles were readable without the extension overlay. No visual code change was made from this sample. |

The browser console showed the deferred-install-banner warning and one 400
“Failed to load resource” entry associated with the Preview root. Its Network
request was unavailable by the time the Network panel was inspected. A reload
captured 111 requests; filtering that capture for status 400 returned no
matching request. Vercel runtime logs for this Preview had no error/fatal
entries in the preceding 30 minutes. The 400 remains an untriaged,
non-reproduced observation, not a confirmed application defect.

No app control was used to create an account, send a message or offer, purchase,
or delete data. No new application defect was confirmed and no code fix was
made in this continuation. Earlier fixes and test evidence remain listed in
[the main QA audit](qa-audit-2026-11-11.md).

## Coverage status

This continuation does **not** establish that every page, interaction, button,
viewport, accessibility state, or multiplayer path has been tested. The audit
still needs authenticated Preview sessions for both disposable QA players to
verify the full friend, guild, trade, auction and multiplayer UI lifecycles.
Full per-route control inventories, all breakpoints/orientations, physical
mobile browsers, accessibility modes, signup/Turnstile and provider billing
edge cases also remain incomplete. Historical API and test-client lifecycle
checks documented in the main audit do not substitute for those browser
flows.
