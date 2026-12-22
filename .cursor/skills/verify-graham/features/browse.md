# Browse

Browse is the same card grid as New, without day headings and without the refresh line. A shop's first read stays off New and stays on this list. `buyer_browse` does not look at `on_new`. `buyer_browse` returns 48 rows a page. The order is `browse_score` descending, then newest. The score is a number on the listing. The weights that produce it stay on the server. Scores stay 0 while `browse_weights` is empty, so Browse is newest first until a full refresh rescores the catalogue. Filters are the same as New. A press opens the dealer's page in a new tab. The heart saves that watch on this device and does not open the dealer.

## Sub-features

- `list`: the Browse tab, route `/browse`. No `feed-day` and no `feed-refresh`.
- `rank`: `browse_score`, then `created_at`, then `id`. The client does not sort.
- `filters`: the same rail and sheet as New. Shop and brand counts come from `listing_facets_v2`.
- `dealer-open`: the card is a link to `listings.source_url`. The press also logs `dealer_click`.
- `empty`: `No watches yet.`

## How to get to it (user POV)

Open the app. The tabs are New, Browse, Wishlist, Dealers, in that order. Press Browse. Scroll for the next page. Press a card to leave for the dealer's site. Press the heart to keep the watch without leaving.

## Driving it with control-graham

Preconditions:

- `up` is ready. `web` is serving the export. `verify-feed` does not open this tab.

- **One screen.** Run `node .cursor/skills/verify-graham/control-graham.mjs screenshot /browse <evidence>/browse.png`. The command presses Browse, waits for a card or for `No watches yet.`, and fails if a day heading is on screen.
- **New is a different list.** `verify-feed` proves the dated grid and the refresh line. A green New run does not prove Browse.

## Gotchas

- A full refresh where at least one shop succeeded and no fatal config error occurred rescores Browse in chunks of listings. A leftover statement timeout is a warning. A one-shop refresh does not rescore. Until that full run, and while `browse_weights` is empty, every score is 0 and Browse is newest first.
- `browse_weights` has row-level security, no policies, and no grants for the app. Anon can read `browse_score` on a card row, because that number is the sort key.
- The refresh line stays on New. Browse passes `null` into the grid, so `feed-refresh` is absent even when New is showing one.
