# Buy

Buy is the catalogue. Every watch on the deck sits under one heading per Pacific day, newest day first: Today and Yesterday include the date, then a weekday and date. The first day heading names the last catalogue refresh that finished, in Pacific time, when one exists. Inside a day, watches sit together by shop, shops in dealer id order, newest first inside a shop. There is no shop heading. Nothing ranks it. A card shows the whole photo, the maker, the reference (or the model), the year, the price, and the shop name on the right. The shop logo sits beside that name when the shop has one. Filters narrow the feed by price, era, case size, shop, and brand. A press opens the dealer's page in a new tab. The heart saves that watch on this device and does not open the dealer.

## Sub-features

- `feed`: the Buy tab, route `/`. `buyer_feed` returns 48 rows a page for the current filter spec. The client does not sort.
- `day-heading`: `Today (Mon D)`, `Yesterday (Mon D)`, or a weekday and date. A previous Pacific year includes the year. The first day heading includes `feed-refresh` when `catalogue_refreshed_at()` returns a finish. The line is `Catalog refreshed today at <time> PT`, `yesterday` while that finish is under 30 hours old and on the previous Pacific day, or a short date such as `Dec 14` when it is older. A previous year includes the year. There is no line when no successful, non-skipped refresh exists. The headings re-read the Pacific date at midnight, when the tab regains focus, and when the app comes forward. The refresh line updates on the same clock.
- `card`: maker, reference or model, year, price, and `feed-card-dealer`. `dealer-icon` when `dealer_logo_url` is set. The photo is the stored file, drawn at the card's width, with height following the file. There is no crop and no resized URL. The text is the width of the card.
- `filters`: `filter-rail` on the left at 1024 wide and up. Below that, `filter-open` opens the same panel as a sheet. Shop and brand counts come from `listing_facets_v2`. A chosen shop or brand with no matches stays in the list, with a count of 0.
- `dealer-open`: the card is a link to `listings.source_url`. Web uses a new tab. The press also logs `dealer_click`.
- `columns`: four cards across when the list beside the rail is 1024 wide, three at 768, two below.

## How to get to it (user POV)

Open the app. Buy is the first tab. There is no sign-in sheet. Scroll for the next page. On a wide window the filters sit on the left: price, era, case size, shop, and brand. Below 1024 wide, Filters opens that same panel. Press a card to leave for the dealer's site. Press the heart to keep the watch without leaving. Pull the list to reload it.

## Driving it with control-graham

Preconditions:

- `up` is ready. `verify-feed` seeds its own 30-day catalogue, so the committed `supabase/seed.sql` is not the grid under test.

- **Whole feed.** Run `node .cursor/skills/verify-graham/control-graham.mjs verify-feed --label before` or `npm run verify:feed`. The signed-out browser checks 1440×900, 1280×720, and 390×844. The first paint is one Pacific-day grid. The seeded catalogue has no successful refresh, so the refresh line is absent, and a line that is present starts with `Catalog refreshed`. The card photo is the whole photograph, each card shows its shop and there is no shop heading, a shop filter narrows Buy to that shop, a press opens the dealer page and not `/listing/`, and no sign-in control is on screen. The fixture shops have no logo, so this run does not prove `dealer-icon`. The photo check fails on the 1440 viewport, where the 240px `tiny.png` fixture is drawn wider than its file, and that failure makes the command exit 1. The other checks are the buy proof. Evidence is `feed/before/` with the screenshots and `verdict.json`.
- **One screen.** Run `web`, then `node .cursor/skills/verify-graham/control-graham.mjs screenshot / <evidence>/buy.png`. The shot shows a day heading, or `No watches yet.`

## Gotchas

- A volume from an older checkout can answer a dealers read while `buyer_feed` is missing. Reset with `supabase db reset --local` and run `up` again. Never pass `--linked`.
- The feed hides a Rolex, a year after 1985, a case width under 33mm, a shop that is not approved, and a watch with fewer than three photos. A null year stays, a null case size stays, and 33mm stays.
- `screenshot /` does not sign in. `--as` is ignored.
- A fixture listing left by `verify-drops` can sit in Today ahead of these shops, because Test Bench's id sorts first. That card's host does not resolve, and the dealer-page check fails. Run `verify-feed` before that import, or reset the local database first.
