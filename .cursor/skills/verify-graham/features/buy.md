# New

New is the catalogue. Every watch on the deck sits under one heading per Pacific day, newest day first: Today and Yesterday include the date, then a weekday and date. The first day heading names when the catalogue last finished refreshing, in Pacific time. Inside a day, watches sit together by shop, shops in dealer id order, newest first inside a shop. There is no shop heading. Nothing ranks it. A card shows the whole photo, the maker, the reference (or the model), the year, the price, and the shop name on the right. The shop logo sits beside that name when the shop has one. Filters narrow the feed by price, era, case size, shop, and brand. A press opens the dealer's page in a new tab. The heart saves that watch on this device and does not open the dealer.

## Sub-features

- `feed`: the New tab, route `/`. `buyer_feed` returns 48 rows a page for the current filter spec and skips a listing with `on_new` false. A shop's first read publishes those watches and they stay off New. A watch added on a later refresh is `on_new` true. The client does not sort.
- `day-heading`: `Today (Mon D)`, `Yesterday (Mon D)`, or a weekday and date. A previous Pacific year includes the year. The first day heading includes `feed-refresh` when a successful refresh is stored. The line is `Catalog refreshed today at h:mm AM PT`, or yesterday, while that finish is under 30 hours old. After that it names the date. No successful `refresh_runs` row means no line. The job runs at 6:00 AM Pacific. Day headings re-read the Pacific date at midnight, when the tab regains focus, and when the app comes forward. The refresh line updates at Pacific midnight and 30 hours after the finish, and when the list is pulled to refresh. Browse does not show this line.
- `card`: maker, reference or model, year, price, and `feed-card-dealer`. `dealer-icon` when `dealer_logo_url` is set. When `listing_photos.card_path` is set, the photo is that public object, a WebP at most 960 pixels wide, at `/storage/v1/object/public/listing-photos/` with no render parameters. If that file fails, or `card_path` is null, the card uses `storage_path` or the source URL. The image is drawn at the card's width, with height following the file. There is no crop. The text is the width of the card.
- `filters`: `filter-rail` on the left at 1024 wide and up. Below that, `filter-open` opens the same panel as a sheet. Shop and brand counts come from `listing_facets_v2`. A chosen shop or brand with no matches stays in the list, with a count of 0.
- `dealer-open`: the card is a link to `listings.source_url`. Web uses a new tab. The press also logs `dealer_click`.
- `columns`: four cards across when the list beside the rail is 1024 wide, three at 768, two below.

## How to get to it (user POV)

Open the app. New is the first tab. There is no sign-in sheet. Scroll for the next page. On a wide window the filters sit on the left: price, era, case size, shop, and brand. Below 1024 wide, Filters opens that same panel. Press a card to leave for the dealer's site. Press the heart to keep the watch without leaving. Pull the list to reload it.

## Driving it with control-graham

Preconditions:

- `up` is ready. `verify-feed` seeds its own 30-day catalogue, so the committed `supabase/seed.sql` is not the grid under test.

- **Whole feed.** Run `node .cursor/skills/verify-graham/control-graham.mjs verify-feed --label before` or `npm run verify:feed`. The signed-out browser checks 1440×900, 1280×720, and 390×844. The first paint is one Pacific-day grid, the first day heading includes the refresh line, the card photo is the whole photograph, each card shows its shop and there is no shop heading, a shop filter narrows New to that shop, a press opens the dealer page and not `/listing/`, and no sign-in control is on screen. The fixture shops have no logo, so this run does not prove `dealer-icon`. The photo check fails on the 1440 viewport, where the 240px `tiny.png` fixture is drawn wider than its file, and that failure makes the command exit 1. The other checks are the New proof. Evidence is `feed/before/` with the screenshots and `verdict.json`. This run does not open Browse.
- **One screen.** Run `web`, then `node .cursor/skills/verify-graham/control-graham.mjs screenshot / <evidence>/buy.png`. The shot shows a day heading, or `No watches yet.`

## Gotchas

- A volume from an older checkout can answer a dealers read while `buyer_feed` is missing. Reset with `supabase db reset --local` and run `up` again. Never pass `--linked`.
- The feed hides a Rolex, a year after 1985, a case width under 33mm, a shop that is not approved, a watch with no photos, and a listing with `on_new` false. A watch with one photo stays. A null year stays, a null case size stays, and 33mm stays. `seed-feed` leaves `on_new` at its default true, so the fixture stays on New.
- `screenshot /` does not sign in. `--as` is ignored.
- A fixture listing left by `verify-drops` can sit in Today ahead of these shops, because Test Bench's id sorts first. That card's host does not resolve, and the dealer-page check fails. Run `verify-feed` before that import, or reset the local database first.
- `seed-feed` writes one successful `refresh_runs` row so the refresh line is on screen. A volume from an older checkout can still serve the feed while `catalogue_refreshed_at` is missing, and then the line stays blank. Reset with `supabase db reset --local` and run `up` again. Never pass `--linked`.
- `seed-feed` leaves `card_path` null, so `verify-feed` still measures the fixture file. The 1440 tiny-photo failure stays. `npm run photos:cards` fills a missing `card_path` and writes nothing until `--write`. A hosted write also needs `--hosted`. Do not run it against the hosted project.
