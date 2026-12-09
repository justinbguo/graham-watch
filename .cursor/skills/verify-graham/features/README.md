# Graham verification map

Read this index, then the feature file, before driving the app.

## Baseline preconditions

- One local stack only, started with `node .cursor/skills/verify-graham/control-graham.mjs up`. API `http://127.0.0.1:54321`. Do not start a second stack.
- App web export at `http://127.0.0.1:8091`, started with the `web` command. `verify-feed` serves its own worktree on 8093 or higher when 8091 belongs to another worktree.
- The app opens light and has no sign-in.
- A buyer does not see a Rolex, a watch whose stored year is after 1985, or a watch whose stored case width is under 33mm. A null year stays, a null case size stays, 1985 stays, 33mm stays, and Tudor stays.
- A card shows dollars from `listings.price_usd_cents`, otherwise the shop's amount and currency. `fx_rates` has row-level security, no policies, and no client grants.
- A shop that is paused, pending, or revoked has no watches the anon key can read. Publishing the shop shows them again. The operator console still lists them.
- The hosted project is out of bounds. Never drive a stack this run did not start.

## Proof and skip reporting

- UI proof is a screenshot plus the `verify-feed` verdict JSON.
- Service proof is the command's JSON: status and row counts.
- A path that cannot be reached is reported with the command that was run and the missing precondition. Do not mark it verified through a different feature.

## Features

`$VG` is `node .cursor/skills/verify-graham/control-graham.mjs`.

- Buy. `/`. `$VG verify-feed`, checks 1 to 7.
- Wishlist. `/saved`. `$VG verify-feed`, check 8.
- Operator console. `npm run operator`. No command opens it. Recipe: [operator.md](./operator.md).
- Publish resume. `operator-bot` import. `$VG verify-publish-resume`.
- Nightly refresh. `npm run refresh` against the local stack. A full run fetches ECB rates from Frankfurter, upserts `fx_rates`, and calls `refresh_listing_usd_prices` before the shop loop. A failed fetch keeps the stored rates and does not fail the job. A one-shop run skips the purge and the rate fetch. A finished catalogue read writes held and stale `source_items` 100 ids at a time and calls `sync_source_availability` with at most 200 seen ids. `npm run test:refresh-chunk` proves the unchunked update is canceled. It needs the local database container and rolls back.
- Catalogue audit. `npm run catalogue:audit`. Writes nothing.
