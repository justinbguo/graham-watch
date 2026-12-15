# Wishlist

Wishlist is the same card grid as New, without day headings, newest save first. The card shows the shop name on the right, and the shop logo beside it when the shop has one. Pulling the list reloads the saved watches. Filters stay on New and Browse. Saved ids live on this device under `graham.saved`. They are not a row in the database. The tab badge is the number of watches still on the catalogue. A sold or hidden watch drops out because the anon read no longer returns it. The heart on a card saves or removes that watch and does not open the dealer.

## Sub-features

- `save`: the button `Save` on a New card. It becomes `Remove from wishlist`.
- `list`: route `/saved`. No day headings. Newest save first.
- `empty`: `Nothing saved yet. Tap the heart on a watch to keep it here.`
- `badge`: the Wishlist tab reads `Wishlist, N` when N is at least 1.

## How to get to it (user POV)

On New, press the heart in the card's top-right corner. Open the Wishlist tab. The watch is there. Press the heart again and it leaves. Another browser on the same machine does not share the list.

## Driving it with control-graham

Preconditions:

- `up` is ready. `verify-feed` seeds the catalogue and serves the web export.

- **Two saves.** `node .cursor/skills/verify-graham/control-graham.mjs verify-feed --label before` saves two watches and checks that Wishlist shows them newest first, with no day heading and no shop heading, and that each saved card shows a shop name. That is the same run as New.
- **Empty list.** `node .cursor/skills/verify-graham/control-graham.mjs screenshot /saved <evidence>/wishlist.png` after `web`, on a browser with no `graham.saved`, shows the empty copy.

## Gotchas

- A reload keeps the list. It is device storage, not a session.
- The badge counts watches the feed can still read. A watch that leaves the catalogue leaves the badge with it.
- There is no dollar total on the tab.
