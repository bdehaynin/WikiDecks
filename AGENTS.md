# WikiDecks repository instructions

## Required baseline and deployment checks

These requirements were explicitly requested by the user after an outdated
branch deployment restored obsolete theme and booster designs.

- Before making changes, fetch the latest `main` from `origin`. Do not assume
  that the current checkout or a previously successful Preview is up to date.
- Inspect the working tree and compare the current branch with the freshly
  fetched `origin/main`. Start new work from that baseline. For ongoing work,
  bring intended changes onto the latest baseline without discarding anyone's
  uncommitted work. Never silently continue on an outdated branch.
- Before deploying, fetch `main` again and verify the intended team, project,
  environment, branch, and commit. If `main` advanced, reconcile and revalidate
  the changes before publishing.
- Inspect active feature branches and Vercel Previews as well as `main`.
  The user's current design may exist only in a feature Preview. Identify
  that branch and exact deployment commit, and preserve its intended changes
  when combining work. Do not assume Production is the latest accepted design.
  The user explicitly selected the existing Production designs for the release
  on 2026-10-15. `feature/card-visual-refresh` at `cc522e2` was tested on Preview
  but its visual redesign is excluded from this release. Preserve the designs
  at Production commit `1dde849` unless the user requests a subsequent change;
  refresh live deployment and branch evidence before future work.
- Review the complete diff against current `origin/main` for unintended
  removals or regressions. Preserve the current theme, card designs, booster
  designs, and existing features except where the user requested a change.
- Before publishing a Preview, check the intended version in a local preview
  or an existing Preview of the same source, and run checks appropriate to the
  affected features. Compare appearance and behavior with the current site;
  a successful build or unit tests alone do not verify design preservation.
- After deployment is Ready, inspect the actual Preview in the browser and
  verify the current theme and affected feature flows. Clearly report any
  verification that requires a signed-in user or could not be completed.
- A Preview deployment does not authorize a Production deployment. Keep
  Production unchanged unless the user explicitly authorizes its release.

`codex/production-setup` and its deployments at `214069e` and `29a2bca` are
obsolete baselines. Do not use them as the starting point for new work.
