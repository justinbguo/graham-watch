# Graham verification map

This directory is the maintained source for verifying Graham's user-facing behavior. Read this index, then the feature file, before driving the app.

## Baseline preconditions

- One local stack only, started with `node .cursor/skills/verify-graham/control-graham.mjs up`. API `http://127.0.0.1:54321`. Do not start a second stack.
- App web export at `http://127.0.0.1:8091`, started with the `web` command. Do not also run `npm run web` on 8081 for the same proof.
- `node .cursor/skills/verify-graham/control-graham.mjs doctor` reports `stack.apiOk: true` and a local URL.
- The app opens light. There is no theme setting.
- A buyer does not see a Rolex, a watch whose stored year is after 1985, or a watch whose stored case width is under 33mm. A null year stays, a null case size stays, 1985 stays, 33mm stays, and Tudor stays. Pausing, revoking, or leaving a shop pending hides its watches. Publishing the shop shows them again.
- `seed` has created `buyer`, `quiet`, and `dealer` (Test Bench). The hosted project is out of bounds.
- Never drive a stack this run did not start.

## Driving conventions

- Start from the baseline unless the feature file says otherwise.
- Prefer accessible names over coordinates. The names that matter are in each feature file.
- Treat every command as literal, including the quotes.
- Data setup goes through `control-graham`. The browser path goes through `screenshot` or the selectors it uses.
- `cleanup` may run after the proof. It must leave the evidence directory in place.

## Proof and skip reporting

- Capture the action and the resulting state, not only the final screen.
- UI proof is a screenshot plus the accessible name of the control that shows the outcome.
- Service proof is the command's JSON: status, row counts, and the captured push body.
- A path that cannot be reached is reported with the command that was run and the missing precondition. Do not mark it verified through a different feature.

## Feature entry contract

Each feature file starts with an H1 and one paragraph a buyer or dealer would recognize. Then exactly four H2 sections, in order: `Sub-features`, `How to get to it (user POV)`, `Driving it with control-graham`, `Gotchas`.

## Features

`$VG` is `node .cursor/skills/verify-graham/control-graham.mjs`. The buyer app has two tabs. There is no sign-in.

- Buy. `/`. A Pacific-day grid from `buyer_feed`: Today, Yesterday, then a weekday and date. Inside a day, one shop's watches sit together, shops in `dealer_id` order, newest first inside a shop. Nothing ranks it. Four cards across at 1024 wide, three at 768, two below. Each photo is the card width in its own shape (`object-fit: contain`). A small file scales up. An aspect taller than 1:2 or wider than 3:1 is letterboxed on `surface`. A card opens the dealer's page in a new tab. `$VG verify-feed`.
- Wishlist. `/saved`. The same cards, no day headings, newest save first. Ids live on the device (`graham.saved`). The heart on a card saves or removes that watch and does not open the dealer. The tab badge is the count shown.
- Operator. `npm run operator`. Local. `$VG verify-operator` hits `operator-bot` and does not open the Vite screen. Recipe: [operator.md](./operator.md).
- Guests. Operator console. Local. The harness does not open the screen. Recipe: [guests.md](./guests.md).
- Fixture import. `$VG import`. Local only. Hosted refuses `action: "fixture"`.
- Nightly refresh. `npm run refresh` against the local stack. A full run fetches ECB rates from Frankfurter, upserts `fx_rates`, and calls `refresh_listing_usd_prices` before the shop loop. A failed fetch keeps the stored rates and does not fail the job. A full run that exits 0 calls `purge_unclaimed_guest_events`. It does not seal a catalogue batch and does not call `notify-drops`. A one-shop run does not purge and does not fetch rates. The loop attempts every approved shop. A plain gateway 503 on one shop stays a warning. A statement timeout on one shop stays a warning too, so the purge still runs. `refreshExitCode` returns 1 when every attempted shop is not ok, including a night of only 503s or only statement timeouts, and when any other shop failure is in the results. A finished catalogue read writes held and stale `source_items` 100 ids at a time and calls `sync_source_availability` with at most 200 seen ids. Each call retires at most 100 missing listings and withdraws at most 100 holds whose reason is not modern, refinished_dial, undated, or under_33mm, and the caller repeats that call while `pending` is true. Those four holds stay unsold. `npm run test:refresh-chunk` proves the unchunked update is canceled. It needs the local database container and rolls back.
- Catalogue audit. `npm run catalogue:audit`. Writes nothing.
- Follow and Drops. No buyer screen. `$VG verify-drops` still opens Messages, so the tour fails. The function proof is local `notify-drops`. Recipe: [drops.md](./drops.md).

The deck, New, onboarding, profile, shop, and inquiry files in this directory describe screens the buyer app no longer has. Do not drive them.

Local reads use `listing_for_buyer`. A paused shop disappears from Buy.
