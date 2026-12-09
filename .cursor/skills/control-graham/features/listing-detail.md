# Listing detail

Opening a watch from the grid shows its photograph, title, price, and dealer context. Pass, Add to wishlist, and `View on dealer site` sit on that screen. Demo listings have a source URL, so the dealer-site button is present. The card deck shows the same details inside the card and does not open this screen.

## Sub-features

- `listing-open-from-deck` is the grid. The card keeps the detail on the card. The grid button named for the watch opens this screen.
- `listing-identity` shows brand/model/year consistent with the deck card.
- `listing-back` leaves with the control named `Close`. Opened from another screen, it goes back. A shared link opens Buy.

## How to get to it (user POV)

- On the grid, open the listing with the button named for the watch's title (demo: `Omega Speedmaster Professional, 1972`). A tile with one photograph uses `Open listing`. On web, a tile with several photographs uses `Listing photos` on the photograph. Demo fixtures have three photographs, so `Open listing` is not on the demo grid.
- A shared link opens this screen with nothing under it. Close opens Buy. On unsigned web the arrival sheet then covers that deck.
- The card deck does not open this screen. Wishlist's photograph does, and that photograph is omitted from the accessibility tree. The row's button is `Message the dealer about <title>`.

## Driving it with control-graham

Preconditions:

- Demo `doctor` green. Demo is signed in, so there is no arrival sheet. At 1280×900 Buy starts on the one-at-a-time deck. `press s` once to reach the grid.

- **Open.** From the grid, `aria-click --role button --name "Omega Speedmaster Professional, 1972"` (the title under the photograph). `wait-settle`.
- **Identity.** `snapshot`: title matches `formatTitle` (e.g. `Omega Speedmaster Professional, 1972`), a dollar price appears, and `View on dealer site` is present. Demo fixtures are USD, so that price is the shop price. A non-USD listing also shows the shop's own price under the dollar amount when a rate exists. A missing rate shows the shop price only.
- **Back.** `aria-click --role button --name "Close"` or `home`. Buy is usable again. There is no control named `Back`. From the grid, Close returns to that grid. A shared link has nothing under it, so Close opens the buy feed.
- **Proof.** `artifacts/<id>/listing.*` showing the title on the detail screen.

## Gotchas

- Demo listing photos load from `picsum.photos`; a blank photo with a correct title is still identity proof — note network failure separately via `network-summary`.
- On the grid the shop name sits on the photograph. The shop icon shows when the shop has a logo. Demo shops have none, so the name stands alone. A failed logo leaves the name alone too.
- Do not require dealer claim or messaging to pass this feature in demo.
- Title and price sit on the headline row with `Close`. `View on dealer site` is a link. `Pass` is absent when the listing was opened from search, when it is already saved, or when it is sold. `Add to wishlist` is absent once the watch is saved. The grid recipe above is a fresh unsold watch, so both buttons are there. A watch already saved in this session is no longer a Buy grid button.
- Pass leaves the same way as Close, after the pass is recorded. A shared link opens Buy. An in-app listing goes back.
