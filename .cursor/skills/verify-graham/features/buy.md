# Buy

Buy is the catalogue. Every watch on the deck sits under one heading per Pacific day, newest day first: Today, Yesterday, then a weekday and date. Inside a day, one shop's watches sit together, shops in dealer id order, newest first inside a shop. Nothing ranks it. A card shows the whole photo, the maker, the reference (or the model), the year, and the price. A press opens the dealer's page in a new tab. The heart saves that watch on this device and does not open the dealer.

## Sub-features

- `feed`: the Buy tab, route `/`. `buyer_feed` returns 48 rows a page. The client does not sort.
- `day-heading`: `Today`, `Yesterday`, or a weekday and date. A previous Pacific year includes the year.
- `card`: maker, reference or model, year, and price. The photo uses `contain`. There is no shop name on the card.
- `dealer-open`: the card is a link to `listings.source_url`. Web uses a new tab. The press also logs `dealer_click`.
- `columns`: four cards across at 1024 wide, three at 768, two below.

## How to get to it (user POV)

Open the app. Buy is the first tab. There is no sign-in sheet. Scroll for the next page. Press a card to leave for the dealer's site. Press the heart to keep the watch without leaving.

## Driving it with control-graham

Preconditions:

- `up` is ready. `verify-feed` seeds its own 30-day catalogue, so the committed `supabase/seed.sql` is not the grid under test.

- **Whole feed.** Run `node .cursor/skills/verify-graham/control-graham.mjs verify-feed --label before` or `npm run verify:feed`. Exit 0. The signed-out browser checks 1440×900, 1280×720, and 390×844. The first paint is one Pacific-day grid, the card photo is the whole photograph, a press opens the dealer page and not `/listing/`, and no sign-in control is on screen. Evidence is `feed/before/` with the screenshots and `verdict.json`.
- **One screen.** Run `web`, then `node .cursor/skills/verify-graham/control-graham.mjs screenshot / <evidence>/buy.png`. The shot shows a day heading, or `No watches yet.`

## Gotchas

- A volume from an older checkout can answer a dealers read while `buyer_feed` is missing. Reset with `supabase db reset --local` and run `up` again. Never pass `--linked`.
- The feed hides a Rolex, a year after 1985, a case width under 33mm, a shop that is not approved, and a watch with fewer than three photos. A null year stays, a null case size stays, and 33mm stays.
- Demo mode (`EXPO_PUBLIC_DEMO=1`) never hits this stack. Do not export the web build with that variable set.
- `screenshot /` does not sign in. `--as` is ignored.
- A fixture listing left by `verify-drops` can sit in Today ahead of these shops, because Test Bench's id sorts first. That card's host does not resolve, and the dealer-page check fails. Run `verify-feed` before that import, or reset the local database first.
