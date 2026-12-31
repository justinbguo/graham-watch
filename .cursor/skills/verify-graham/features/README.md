# Graham verification map

This directory is the maintained source for verifying Graham's user-facing behavior. Read this index, then the feature file, before driving the app.

## Baseline preconditions

- One local stack only, started with `node .cursor/skills/verify-graham/control-graham.mjs up`. API `http://127.0.0.1:54321`. Do not start a second stack.
- App web export at `http://127.0.0.1:8091`, started with the `web` command. Do not also run `npm run web` on 8081 for the same proof.
- `node .cursor/skills/verify-graham/control-graham.mjs doctor` reports `stack.apiOk: true` and a local URL.
- The app opens light. There is no theme setting.
- The app has no accounts. No route signs anyone in, and no route reads a session.
- A buyer does not see a Rolex, a watch whose stored year is after 1985, or a watch whose stored case width is under 33mm. A null year stays, a null case size stays, 1985 stays, 33mm stays, and Tudor stays. The shop's owner, the importer, and an operator still see that row.
- Cards show a dollar price from `listings.price_usd_cents`. A USD shop price is that amount. Another currency uses `fx_rates`. A missing rate shows the shop's price only. `fx_rates` has row-level security, no policies, and no client grants. Buyers do not read it.
- A shop that is paused, pending, or revoked has no watches a guest can read. Publishing the shop shows them again. The operator console still lists them. The shop's owner still reads that shop's rows.
- `seed` has created `buyer`, `quiet`, and `dealer` (Test Bench) for the harness. The app never signs them in. The hosted project is out of bounds.
- Never drive a stack this run did not start.

## Driving conventions

- Start from the baseline unless the feature file says otherwise.
- Prefer accessible names over coordinates. The names that matter are in each feature file.
- Treat every command as literal, including the quotes.
- Data setup goes through `control-graham`. The browser path goes through `screenshot`, `verify-feed`, or the selectors those commands use.
- `cleanup` may run after the proof. It must leave the evidence directory in place.

## Proof and skip reporting

- Capture the action and the resulting state, not only the final screen.
- UI proof is a screenshot plus the accessible name of the control that shows the outcome.
- Service proof is the command's JSON: status, row counts, and the captured push body.
- A path that cannot be reached is reported with the command that was run and the missing precondition. Do not mark it verified through a different feature.

## Feature entry contract

Each feature file starts with an H1 and one paragraph a buyer, dealer, or operator would recognize. Then exactly four H2 sections, in order: `Sub-features`, `How to get to it (user POV)`, `Driving it with control-graham`, `Gotchas`.

## Features

`$VG` is `node .cursor/skills/verify-graham/control-graham.mjs`.

- New. `/`. Local. Watches in a Pacific day sit together by shop, with no shop heading. A shop's first read is published with `on_new` false and stays off this list. A card shows the shop name and, when the shop has one, its logo. The first day heading includes `feed-refresh`: when the latest successful refresh finished, in Pacific time. A finish under 30 hours old says today or yesterday. An older finish says the date. No successful run means no line. The job is 6:00 AM Pacific. The day headings re-read the Pacific date at midnight. A chosen shop or brand with no matches stays in the filter list. Filters for price, era, case size, shop, and brand sit on the left at 1024 wide, and a Filters button opens them below that. `$VG verify-feed` checks the grid, the shop name, the refresh line, and a shop filter. The fixture leaves `card_path` null, so the card loads the source file. The photo check fails on the 1440 viewport, where the 240px fixture is drawn wider than its file, so the command exits 1. `$VG screenshot /` is one screen. Recipe: [buy.md](./buy.md).
- Browse. `/browse`. The same grid with no day headings and no refresh line, including a shop's first read, ordered by `browse_score` descending, then newest. Scores stay 0 while `browse_weights` is empty, so that order is newest first until a full refresh rescores the catalogue in chunks. `$VG screenshot /browse` fails if a day heading is on screen. Recipe: [browse.md](./browse.md).
- Wishlist. `/saved`. Saved ids live on the device. The card shows the shop name. There is no day heading and no shop heading. The same `verify-feed` run checks two saves. Recipe: [wishlist.md](./wishlist.md).
- Dealers. A press opens the dealer master sheet and leaves the current tab selected. `/dealers` redirects to New. The harness has no Dealers screen. Recipe: [dealers.md](./dealers.md).
- Guest dealer click. Opening a card calls `log_guest_events` with `dealer_click`. The operator Guests screen lists devices. The harness does not open that screen. Recipe: [guests.md](./guests.md).
- Follow and Drops. No buyer screen. `$VG verify-drops` proves the local `notify-drops` function and the push capture. Recipe: [drops.md](./drops.md).
- Operator. `npm run operator`. Local. `$VG verify-operator` hits `operator-bot` and then checks New for the maker `Bot Proof`. It does not open the Vite screen. Recipe: [operator.md](./operator.md).
- Fixture import. `$VG import`. Local only. Hosted refuses `action: "fixture"`.
- Nightly refresh. `npm run refresh:direct` is the daily run, at 6:00 AM Pacific. `pg_cron` dispatches the workflow in the half hour after 6:00 AM Pacific. The GitHub cron `37 15 * * *` is the fallback and re-reads only shops with no successful `refresh_runs` row in the last 20 hours. It skips the run when every approved shop already succeeded. A forced run reads every shop. It imports `import-listings` in Deno and reads approved shops concurrently (`REFRESH_CONCURRENCY`, default 3). Shopify requests from that run share one pace of 4 seconds, and each shop has 15 minutes. The direct runner walks a Shopify feed in one pass and does not re-read `robots.txt`, `meta.json`, `cart.js`, or `source_items` on every page. An unfinished shop keeps one `catalogue_reads` row: the next page, the original read time, and the running counts. The next sync continues there with that read time, so watches from an earlier slice are not marked sold. Newly discovered watches publish even when a read checkpoints early. Absence retirement still waits for a complete read. The row is deleted when the read finishes. A row older than seven days is dropped and that shop starts over. An unfinished shop is not a successful `refresh_runs` row. It does not call the edge function. A robots.txt answer of 429 or 5xx, or a 2xx whose body is HTML, waits the longer of the backoff (about 5, 15, 45, then 90 seconds) and the `Retry-After` header, and never more than 90 seconds. A Shopify 429 uses that same wait and pauses the shared pace. A crawl-delay over 10 seconds is refused. A delay of 10 seconds or less is waited. When the remaining budget cannot fit the next pause, the read checkpoints and the shop resumes later instead of failing the run. Squarespace HTML collection reads append a cache-busting query parameter when `robots.txt` allows it. `npm run refresh` is the old edge loop and is not this job. A full run fetches ECB rates from Frankfurter, upserts `fx_rates`, and recomputes non-USD `listings.price_usd_cents` in chunks of listings so each statement stays inside the 8s API timeout. A failed fetch keeps the stored rates and does not fail the job. A failed recompute also does not fail the job. One shop skips purge and that rate fetch. A full run where at least one shop succeeded and no fatal config error occurred calls `purge_unclaimed_guest_events` and rescores Browse in chunks of listings. A leftover rescore timeout is a warning and does not fail the job. It does not seal a catalogue batch and it does not call `notify-drops`. A read that finds live watches and publishes none, because they are held, says how many are held instead of reporting 0 listings. A full run emails a report when `RESEND_API_KEY` and `REFRESH_REPORT_TO` are set. A missing key skips the mail and does not fail the job. A one-shop run does not email. Leave those unset on a local proof. Each shop loads its `source_items` before the crawl. A live or held card on an HTML index is not fetched again, and neither is a sold or held Shopify, Wind Vintage, or Shopware row that the feed still marks unavailable. `syncCatalog` upserts a row only when its content, availability, or hold changes. An unchanged live or linked row is stamped `last_seen_at` and keeps its `text_hash` and `error`. Adoption and the availability sweep run once, on the last slice, over linked rows. `queuePublish` does not clear `error`.
- Catalogue audit. `npm run catalogue:audit`. Writes nothing.

The tabs are New, Browse, Wishlist, and Dealers. Dealers opens the master sheet and is not a Graham screen. The buyer app does not have sign-in, Messages, a Drops feed, Profile, Settings, search, a shop page, a listing page, or an inquiry sheet. Those paths show `This page is not on Graham.` Filters are on New and Browse.
