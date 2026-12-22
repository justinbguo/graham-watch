# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/ before writing any code.

# App map

Graham is a vintage-watch aggregator. Buyers browse watches that dealers already list on their own sites, and the watch opens on the dealer's page. The app has no accounts. Operators approve which shops reach the catalogue. The phone and web app is Expo SDK 57 (Router, React Native). Data is Supabase (Postgres, edge functions, and Auth for the operator console). Vercel builds the Expo web export from `main` (`vercel.json`). The operator console is a separate Vite app in `operator/`, with its own `operator/vercel.json`.

Longer guides stay where they are. Update this file when a route, table, function, or workflow changes, and delete the sentence that change makes false.

| Question | Read |
| --- | --- |
| How to run, reset, and operate | [docs/OPERATING.md](docs/OPERATING.md) |
| How to ship a change | [docs/DEVELOPING.md](docs/DEVELOPING.md) |
| What the product is supposed to do | [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md) |
| Visual rules | [docs/DESIGN.md](docs/DESIGN.md) and `src/lib/design.ts` |
| Auth | [docs/AUTH.md](docs/AUTH.md) |
| Scraping a shop site | [docs/SCRAPING.md](docs/SCRAPING.md) |
| Deals and fees | [docs/TRANSACTIONS.md](docs/TRANSACTIONS.md) and [docs/MARKETPLACE.md](docs/MARKETPLACE.md) |
| Phone builds | [docs/PHONE.md](docs/PHONE.md) |
| Which shops the scraper can read | [docs/dealer-site-readiness.md](docs/dealer-site-readiness.md) |
| Cursor rules | `.cursor/rules/` (judgment, architecture, data, design, Supabase, teaching) |

`studio/` is a Next.js Higgsfield template (`npm run studio`). It is not the operator console and not the Expo app.

## Routes

Expo Router lives in `src/app`. Tabs are in `src/app/(app)/(tabs)/_layout.tsx`.

Four tabs, left to right on a phone:

- **New** (`index`). Every watch on the catalogue under one heading per Pacific day, newest day first: Today, Yesterday, then e.g. Monday, Dec 7. Inside a day, watches sit side by side grouped by shop in `dealer_id` order, newest first inside a shop. Nothing ranks it. `src/data/feed.ts` calls `buyer_feed` 48 rows a page with the filter spec and the last card's four sort keys as the cursor. The client does not sort. Filters (`src/features/filters`) are price band, era, case size, shop, and brand: a rail on the left at 1024 wide and up, a Filters button that opens a sheet below. The shop and brand counts come from `listing_facets_v2` with the same spec. The list beside the rail shows four cards across at 1024 wide, three at 768, two below. A card shows the whole photo, then the maker, the reference (or model), the year, and the price, with the shop's name on the right. The text is as wide as the photo, never narrower than 60% of the card slot. The card opens the dealer's page in a new tab. The first day heading names when the latest successful refresh finished, in Pacific time, from `catalogue_refreshed_at()`.
- **Browse** (`browse`). The same grid and the same filters, with no day headings and no day labels. `buyer_browse` pages 48 rows, ordered by `listings.browse_score` descending and then newest first. The score is written on the listing by a trigger and by a chunked rescore at the end of a full catalogue refresh. The weights live in `browse_weights`, which has row-level security, no policies, and no anon or authenticated grants. The service role reads and writes that table. A full run with an empty weight table leaves every score at 0, so Browse is newest first until weights are loaded.
- **Wishlist** (`saved`). The same grid with no day headings, newest save first. Saved ids live on the device (`graham.saved` through `src/lib/secureStorage.ts`), never in the database. A sold or hidden watch drops out because the anon read no longer returns it. The tab badge is the count shown. The heart in a card's top-right corner saves or removes a watch without opening the dealer.
- **Dealers** (`dealers`). A press opens the Graham Dealer Master sheet at `https://docs.google.com/spreadsheets/d/1ySDEm8f4l3SNNBrbkJDtwwJdVeUF6omle3c6fpJuR08` in a new browser tab on web, or with `Linking.openURL` on native. The press is cancelled, so the current Graham tab stays selected. `/dealers` redirects to New.

No route signs anyone in, and no route reads a session. The Supabase client is anon only (`src/lib/supabase.ts`). The app opens light, with no theme setting. A path that is not a screen shows `+not-found` ("This page is not on Graham.").

Desktop web puts the tab bar on top (`useIsDesktopWeb`). A wide window that is not desktop web uses a left rail.

## Who does what

**Buyer.** Opens the app and scrolls New or Browse. A card press opens the dealer's page. The heart saves a watch to Wishlist on this device. Dealers opens the dealer master sheet. There is no sign-in, profile, message, or shop page.

**Dealer.** Nothing in the app. A shop reaches the catalogue when an operator publishes it (`dealers.permission`).

**Operator.** Not a tab. `npm run dealers` (service role) and `operator/` (anon key plus a row in `operators`). Both approve shops. RLS stops a dealer from approving their own shop. The console has five screens: Dealers, Refreshes (`operator/src/Refreshes.tsx`, backed by `operator_refresh_runs` and `operator_shop_refresh_detail` for batch health, per-shop errors, hold breakdowns, and item errors), Guests (`operator/src/Guests.tsx`, listing each signed-out device, its sessions newest first, and the full event log per session in Pacific time), Activity, and Add shops. A shop whose latest refresh did not succeed is marked `stale` on Dealers and Refreshes. Its previous catalogue stays on the buyer deck.

## Data

Migrations are append-only under `supabase/migrations`. Types come from `npm run db:types` into `src/lib/database.types.ts`. App code imports `Database` from `src/lib/database.ts`. Do not hand-edit the generated file.

Tables:

- People and access: `profiles`, `operators`, `operator_actions`
- Shops: `dealers`, `dealer_applications`, `dealer_claim_codes`, `dealer_follows`, `import_jobs`, `source_items`, `refresh_runs`, `catalogue_reads`
- Watches: `listings` (`pacific_day` is generated from `created_at` in `America/Los_Angeles`, `browse_score` is the Browse order key, `on_new` is false for stock published from a shop's first read), `listing_photos`, `swipes`, `watch_models`, `watch_catalog_sync`
- Browse rank: `browse_weights`. RLS on, no policies, and no anon or authenticated grants. The service role is the only client that can read or write it. `listing_browse_points` and `refresh_browse_scores` are security definer and are not granted to anon. `buyer_browse` is security invoker and returns the card columns plus `browse_score` for the cursor. It does not return a weight.
- Rates: `fx_rates`. RLS on, no policies, and no client grants. The service role writes the daily ECB table. Buyers do not read it. `listings.price_usd_cents` is the dollar amount those rates imply, and null when the currency has no rate.
- Mail: `inquiries`
- Community: `exchange_posts`, `exchange_comments`, `exchange_photos`, `exchange_votes`
- Messages and deals: `conversations`, `conversation_members`, `messages`, `conversation_reads`, `conversation_deals`, `checkout_defaults`, `deal_reviews`
- Drops: `drop_notifications`, `drop_views`, `device_push_tokens`
- Buyer events: `buyer_events`. Append-only. `log_buyer_events` writes a signed-in row. `log_guest_events` writes an unclaimed row (`user_id` null, `guest_key` required). `claim_guest_events` fills `user_id` when that device signs in. The app has no sign-in, so it never calls it. Operators read accounts through `operator_accounts` and `operator_account`, and guests through `operator_guests`, `operator_guest`, and `operator_claim_guest`. The service role keeps the only table select. Deleting an account deletes its events; deleting a listing does not. The app sends one event: a `dealer_click` through `log_guest_events` when a card opens the dealer's page (`src/data/guestEvents.ts`, device key `graham.guest.key`). The surface is `buy` on New, `browse` on Browse, and `wishlist` on Wishlist.
- Guest devices: `guest_devices`. One row per stable guest key (country and device type). RLS on, no policies, and no client grants. The service role can select. `purge_unclaimed_guest_events` deletes unclaimed guest rows older than 180 days.

Row-level security is on for these tables. The anon key ships in the app. Policies are proved by `npm run test:rls`. The three gates (`profiles.account_type`, `dealers.claimed_by`, `dealers.permission`) are explained in [docs/OPERATING.md](docs/OPERATING.md). `dealer_claim_codes` has RLS and no policies, so the app cannot read codes. Counts and dealer lists that must hide columns are SQL functions (`listing_counts`, `operator_dealers`), not extra tables. `listing_for_buyer(listings)` is the one predicate for a buyer. It rejects a Rolex brand, a known year after 1985, a case width under 33mm, and a shop that is not approved. A null year stays, a null case size stays, 33mm stays, and Tudor stays. Pausing, revoking, or leaving a shop pending hides its watches from guests and signed-in buyers without hiding each listing. Publishing the shop shows them again. `listing_on_deck(listings)` is the guest catalogue predicate (active, unsold, `photo_count` at least 1, and `listing_for_buyer`). `buyer_feed(p_after_day, p_after_dealer, p_after_at, p_after_id, p_limit, p_spec)` is the New read: security invoker, so those policies decide which rows exist. `p_spec` is null or a jsonb object with `brands`, `dealers`, `prices` (cents bands), `sizes`, and `eras`, parsed once by `listing_filter.parse_spec`; a malformed spec raises 22023. It returns the card columns, the first photo, `dealer_name`, `dealer_logo_url`, and `day` (`pacific_day`), ordered `(day desc, dealer_id, created_at desc, id desc)` with a keyset cursor over those four, on `listings_buyer_feed_active_idx`. It skips a listing whose `on_new` is false. `listing_photos.card_path` is a public Storage object, a WebP at most 960 pixels wide, written when the photo is copied. `buyer_feed` and `buyer_browse` return it. The card requests that object when the column is set, and `storage_path` when it is null or the card file fails to load. The URL is `/storage/v1/object/public/listing-photos/` with no render parameters. `npm run photos:cards` fills `card_path` for rows that do not have one. It writes nothing until `--write`. A hosted write also needs `--hosted`. The anon listing policy keeps active, unsold rows whose `photo_count` is at least 1. A restrictive select policy applies `listing_for_buyer` to security invoker reads, so search, a shop page, the wishlist, drops, and a direct listing link follow it. The shop owner, the importer, and an operator can still read the row.

## Edge functions

Code is `supabase/functions`. `verify_jwt` stays on for every function except `operator-bot`. A project secret key (`sb_secret_...`) is not a JWT, so the gateway would reject it before that function could check `GRAHAM_OPERATOR_SECRET`. Deploy is the `Deploy edge functions` workflow, not a pull request check. Do not deploy from an agent session unless someone asked.

| Function | Who calls it | What it writes |
| --- | --- | --- |
| `import-listings` | Operator (`operator/src/importer.ts`, `scripts/_import.mjs`). Nightly refresh sends `action: "scheduled-refresh"` with the service role and `x-graham-cron-secret`. Local proof sends `action: "fixture"`, which the hosted function refuses. | Listings, photos, `import_jobs`, `source_items`. Adapters are Shopify, Squarespace (HTML `data-context`, or the older product-list markup, not `?format=json`; a one-photo grid is filled from the product page at publish, and a refresh does not store a shorter gallery). Squarespace also reads Wind Vintage from the homepage image grid (not the sitemap, not `?format=json`). Each page's PRICE line and the last Squarespace button are the price and stock. The description is the text after the product heading and before PRICE, so the site header is not part of the watch. SALE PENDING and SOLD are not for sale. A page with no price and no status button is skipped. WooCommerce Store API (in-stock, `orderby=id` when robots.txt allows it, otherwise the same URL without `orderby` or `order`, and a `/product-category/<slug>/` URL reads that category), and Wix Stores (sitemap plus product-page JSON-LD). Shopware for antique-watches.de reads `/Herrenuhren/` and `/Damenuhren/` with `?p=` pagination only, then each product page's `product:brand`, `product:price:amount`, and `product:price:currency`. The external id is the stock number in the last URL segment. Gallery photos are the full-size `data-full-image` URLs. The sitemap is not used for availability. A product page with no `btn-buy` is not for sale. Watchnet for Private Eyes reads the watchnet.co.jp English `/en/item/index/<id>/sell_state:sell` lists and each `/en/item/view/<id>` page, skips a watch that is unpriced, on hold, consigned with no price, or sold, stores yen times 100 with currency JPY, and records gallery URLs from the item HTML without fetching `/media/`. SELECT (https://select-watch.tokyo/) is hand-built static HTML. The homepage lists every p<N>.html card. HTML comments are stripped before the Sold Out ribbon is read. Only live cards are fetched, at 1 request per second or slower. Rolex and Air-King cards are not fetched. A par_acs card is held as accessory. A decade such as 1960年代製 is stored as the first year of that decade. The price is stored as yen times 100 with currency JPY, matching the other JPY shops. SELECT, Shopware, and Watchnet are tried before Shopify, and so are BASE, EC-CUBE, CARESE, and Uhren Eder. SELECT and Shopware run before Watchnet because those hosts also answer products.json. BASE (shop.jwatchman.com) reads `/?page=` and keeps a 【腕時計】 card that is not sold, archived, or on hold. 【金属ブレスレット】 is an accessory, 【置時計】 is a clock, and 懐中時計 is not a watch. The walk stops when a listing page repeats one already read, and after three pages with no in-stock wristwatch. EC-CUBE (firekids.jp) reads `/products/list` with `status[]=1` and `disp_number=120`, strips a doubled `https://firekids.jp` off JSON-LD image URLs, and treats a 取り置き card as not for sale. CARESE (antiquewatch-carese.com) reads `/mens-watch` until three pages are entirely sold, skips ladies' watches, and holds a pocket-watch path. All three store yen times 100 with currency JPY and wait about one second between requests. Uhren Eder (uhreneder.de) reads `/en/watches/ue-wristwatches.php` and each for-sale detail. A Rolex card, a sold price, an on-hold price, and a missing price are not fetched. The stock id is `uhreneder:` plus the `ue-watch-order.php?nr=` number. The price is stored as euro cents. Dial grade 2 is a repainted dial. Gallery paths under `ue-images/uhren/ue-ue-galerie` are stored as absolute URLs. The read is complete only when that list page parsed, and requests wait about one second. クォーツ and クオーツ use the quartz hold, and a Movement line is that signal when the page has one. リダン, 再塗装, and 文字盤再生 use the refinished-dial hold. 懐中時計 uses the pocket-watch hold. Caps, shirts, gift cards, and advertisement listings are held. A crawl-delay over 5 seconds is refused. A shorter one is waited inside one run's time budget. When the remaining budget cannot fit that pause, the read checkpoints and the shop does not fail. A strap, accessory, clock, or other non-wristwatch is stored with `source_items.hold_reason` (`not_a_watch` for a pocket watch, money-clip watch, empty case, movement-only part, Ersatzteil, Uhrwerk spare, framed ad, or collectible; `accessory` for jewelry, apparel, and a Zeigersatz or hand set; `strap` for a strap named only in the body) and is not published. A comma-separated Woo category list is checked category by category. A breadcrumb still uses its last segment. A brand the model leaves blank or fills with a stand-in (`null`, `/null`, `.`, `/`, `other`) is held as `not_a_watch`. A new catalogue row whose known year is 2000 or later, or whose title or model matches the modern line list, is stored with `hold_reason` `modern` and is not published. A refresh keeps that hold and does not change an existing listing's status. A new catalogue row with no year and no pre-1986 evidence is stored with `hold_reason` `undated` and is not published, quartz whose year is unknown or 1980 or later is held as `modern`, and a Shopify price is stored with the currency of that amount. The home-country market is read only when `/cart.js` names its currency. When `/cart.js` cannot name a currency, `products.json` is requested in the shop currency from `meta.json`. A disallowed cart file is not fetched. A new catalogue row whose case width is under 33mm is stored with `hold_reason` `under_33mm` and is not published. Strap width, lug width, lug-to-lug, thickness, and a movement size such as 30mm Caliber do not count. A labeled case size decides, and the smaller number of a pair such as 22x38mm is the width. A null size stays publishable, and so does 33mm. A refresh keeps an `under_33mm` hold and does not change an existing listing's status. A new catalogue row whose title or description says the dial was refinished, redialed, repainted, restored, reprinted, a service dial, or re-lumed is stored with `hold_reason` `refinished_dial` and is not published. A phrase that says the dial was not refinished, or never refinished, stays publishable. A refresh keeps a `refinished_dial` hold and does not change an existing listing's status. A title marked `(Objet)` is an accessory unless the title also says watch. Pendant, lapel, brooch, and handheld stopwatch rules are in the classifier and switched off. The next availability sweep marks a strap, accessory, clock, or `not_a_watch` hold sold with `sold_source` `not_a_watch`. A `modern`, `refinished_dial`, `undated`, `under_33mm`, or `baseline` hold stays unsold. A new dealer (`dealers.baselined_at` is null) stores its initial catalogue with `hold_reason` `baseline` until the first complete read finishes. That read publishes watches that pass the usual holds with `on_new` false, so they show in Browse and stay out of New. A later refresh publishes a genuinely new watch with `on_new` true. An unfinished first read does not publish, and every page of that read keeps the baseline hold, including a read that resumes on a later day. A baseline row that already has a listing stays held. A dealer who already marked it sold keeps that mark. `discover` and `preview` write nothing. || `notify-drops` | `scripts/refresh.mjs` after a catalogue write. Same service role and cron header. | `drop_notifications`, then an Expo push. Local stacks may set `EXPO_PUSH_URL` only when `SUPABASE_URL` is a local host. |
| `notify-drops` | No caller. The nightly refresh no longer calls it. | `drop_notifications`, then an Expo push. |
| `claim-dealer` | No caller. The app's claim flow is gone. | A mailbox code, then the claim. |
| `verify-application` | No caller. The app's apply flow is gone. | A code for an application mailbox. |
| `inquiry-draft` | No caller. The app's inquiry flow is gone. | Nothing. Returns the email text. The dealer address stays on the server. |
| `send-inquiry` | No caller. The app's inquiry flow is gone. | Sends the inquiry mail and updates the inquiry row. |
| `operator-bot` | A bot that holds `GRAHAM_OPERATOR_SECRET` and calls the function over HTTPS. No signed-in session. | Discover, inspect, and import. Inspect and import read one Shopify page per call and store the next page on the running `import_jobs` row, so the same body continues the feed. A finished read is reused for six hours, and each later import publishes one batch of two watches and returns `publish.pending`. While a page remains, `catalogue` is `partial` and `publish.pending` is the real queue, which is still empty. Fixture import on a local stack. Approve and unapprove through `bot_set_dealer_permission`. `enrich-icons` refreshes `dealers.logo_url` and does not import listings. It is a dry run unless `dryRun` is false. Reads one shop's listing counts and latest `import_jobs` row. Audit rows in `operator_actions` with `actor` `operator-bot`. |

`npm run refresh:direct` is the daily Catalogue refresh at 6:00 AM America/Los_Angeles. `pg_cron` dispatches `.github/workflows/refresh.yml`; the GitHub schedule `37 15 * * *` is the fallback and re-reads only shops with no successful `refresh_runs` row in the last 20 hours. It imports `supabase/functions/import-listings/` directly in Deno and runs approved shops concurrently (`REFRESH_CONCURRENCY`, default 3) without the 2s edge-isolate CPU cap. An unfinished shop keeps one `catalogue_reads` row (next page, the original read time, running counts). The next sync continues there with that read time, so watches from an earlier slice are not marked sold. The row is deleted when the read finishes. A row older than seven days is dropped and that shop starts over. Until the table exists, a night still reads within its budget and does not resume the next night. A scheduled edge-function Shopify sync reads one `products.json` page per call. The direct runner (`direct: true`) walks the full Shopify feed inside a single 15-minute budget without re-reading `robots.txt`, `meta.json`, `cart.js`, or `source_items` per page, and still checkpoints to `catalogue_reads` if a shop runs out of time. Known shops try their stored `source_items.provider` adapter first. Newly discovered watches publish even when a read checkpoints early; absence retirement still waits for a complete read. Squarespace HTML collection reads append a cache-busting query parameter when `robots.txt` allows it so stale CDN pages do not delay drops. If `GRAHAM_FETCH_PROXY_URL` is set, `fetchText` retries bot-challenged responses (403, 429, 5xx, or an HTML challenge on a plain-text/JSON request) through that proxy. An unfinished shop is not a successful `refresh_runs` row, so the 20-hour skip does not skip it. A shop whose feed does not answer keeps its previous listings. The job exits 0 when at most one shop failed and that shop's newest successful `refresh_runs` row is at most 3 days old. Two or more failed shops, a fatal error, or a shop whose last success is older than 3 days exit 1. A full run fetches ECB rates from Frankfurter once, upserts `fx_rates`, and calls `refresh_listing_usd_prices`. A failed fetch keeps the stored rates and does not fail the job. A full run where at least one shop succeeded and no fatal config error occurred calls `purge_unclaimed_guest_events` (unclaimed guest rows older than 180 days) and rescores Browse in chunks of listings so each statement stays inside the 8s API timeout. A leftover rescore timeout is a warning and does not fail the job. A one-shop run (`npm run refresh:direct -- <dealer-id>`) does not purge, does not fetch rates, and does not rescore. A listing write still updates that row's `browse_score` from the trigger. `npm run catalogue:audit` compares each approved shop's public feed with the catalogue and writes nothing. `catalogue_refreshed_at()` returns the newest `refresh_runs.finished_at` among runs that succeeded and were not skipped. The anon key can call it. Failures, skips, and shop rows stay on the ledger.

## CI and deploys

| Workflow | When | Jobs |
| --- | --- | --- |
| `CI` (`.github/workflows/ci.yml`) | Push to `main`, and every pull request | `app` (`check:comments`, typecheck, web export, planner tests), `operator ui`, `edge functions` (`deno check` on all seven + direct refresh runner, then `deno test`), `database` (migrations, `test:rls`, `test:refresh-chunk`, generated types) |
| `Catalogue refresh` | 6:00 AM America/Los_Angeles via `pg_cron`, GitHub cron `37 15 * * *` fallback, and manual | `npm run refresh:direct` against hosted |
| `Deploy edge functions` | Push to `main` that touches `supabase/functions/**`, `supabase/config.toml`, `scripts/deploy-functions.mjs`, or the workflow file. Manual deploys every function. | Ships every function when any function source, a shared folder, config, the deploy script, or the workflow changes. A test-only change ships nothing. Does not apply migrations. |

Vercel deploys the Expo web app from `main`. Preview builds run on pull requests. See [docs/DEVELOPING.md](docs/DEVELOPING.md).

## Env and secret names

Names only. Values stay in GitHub Actions secrets, Supabase function secrets, or gitignored `.env.local` files.

App (`EXPO_PUBLIC_*`, public in the binary): `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_POSTHOG_KEY`, `EXPO_PUBLIC_POSTHOG_HOST`, `EXPO_PUBLIC_SENTRY_DSN`.

Local auth provider config for `supabase start`: `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID`, `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`, `SUPABASE_AUTH_EXTERNAL_APPLE_CLIENT_ID`, `SUPABASE_AUTH_EXTERNAL_APPLE_SECRET`.

Operator UI: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.

Studio server: `HF_API_BASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.

Edge functions: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GRAHAM_CRON_SECRET`, `GRAHAM_OPERATOR_SECRET`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_CONCURRENCY`, `PHOTO_CONCURRENCY`, `SCRAPE_PROVIDER`, `JINA_API_KEY`, `FIRECRAWL_API_KEY`, `EXPO_ACCESS_TOKEN`, `EXPO_PUSH_URL`, `APP_ORIGIN`, `SUPPORT_EMAIL`, `INQUIRY_FROM`, `RESEND_API_KEY`, `SMTP_HOST`, `SMTP_PORT`.

`GRAHAM_OPERATOR_SECRET` is the project's secret key (`sb_secret_...`), set with `supabase secrets set`. The bot stores that one value and sends it as the bearer token. The calls are in [docs/OPERATING.md](docs/OPERATING.md).

GitHub Actions secrets: `SUPABASE_ACCESS_TOKEN`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GRAHAM_CRON_SECRET`, `GRAHAM_FETCH_PROXY_URL`, `RESEND_API_KEY`, `REFRESH_REPORT_TO`, `REFRESH_REPORT_FROM`.

## Verification

`.cursor/skills/verify-graham/control-graham.mjs` drives the local stack. One local stack, project id `graham-watch`, API `http://127.0.0.1:54321`, web `http://127.0.0.1:8091`. Read `.cursor/skills/verify-graham/SKILL.md` and `features/README.md` before driving a feature. The hosted project is out of bounds for that harness.

`npm run verify:feed` seeds a local 30-day catalogue and checks, signed out, that the first paint is one Pacific-day grid with a heading per shop, whose cards show a whole photo and the shop name and open the dealer page, with no sign-in control, that a shop filter narrows New to that shop, and that two saves are the wishlist, newest first. The photo check fails on the 240px fixture file drawn wider than it is.

## Comments and docs

Do not add comments. Do not add markdown files. `AGENTS.md` is the only
product doc you extend, and only with a fact that a route, table, function,
or workflow change just made true. Delete the sentence that change made false.

A comment is allowed only when the code cannot show the constraint: a
platform limit, a rejected alternative that looks obvious, or an argument
that is unused on purpose. One line. Name the constraint. Do not restate
the next line, the history, or a doc.

Allowed docs besides this file: `CLAUDE.md` (the one-line pointer),
`.cursor/rules/` invariants, and a principle skill.
`studio/` is a vendored template. Do not treat its markdown as Graham.

Setup, design essays, product specs, and per-shop scrape logs are not docs.
If a rule is not in this file or in a cursor rule, it is not a rule.

## Rules that bite

- `src/app/**` is routes only. Data lives in `src/data/`. A feature that grows past one screen lives in `src/features/<name>/`.
- No literal colors, font sizes, or raw gaps in components. Tokens are `src/lib/design.ts`.
- Never edit a migration that has already run. Add a new file.
- `npm run db:push` against hosted is a production schema change. Do not run it from an agent session unless someone asked.
