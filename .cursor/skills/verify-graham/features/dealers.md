# Dealers

Dealers is a tab, not a Graham screen. Pressing it opens the Graham Dealer Master sheet in a new browser tab on web, or with the system browser on a phone. The press is cancelled, so the tab that was already selected stays selected. Opening `/dealers` redirects to New.

## Sub-features

- `tab`: tab `Dealers`, after Wishlist. The icon is a storefront.
- `sheet`: the press opens `https://docs.google.com/spreadsheets/d/1ySDEm8f4l3SNNBrbkJDtwwJdVeUF6omle3c6fpJuR08`.
- `stay`: `tabPress` is cancelled. New, Browse, or Wishlist remains the selected tab.
- `redirect`: `/dealers` redirects to `/`.

## How to get to it (user POV)

Open the app. The tabs are New, Browse, Wishlist, Dealers, in that order. Press Dealers. The sheet opens away from Graham. The catalogue tab you were on stays on screen.

## Driving it with control-graham

Preconditions:

- `up` is ready. The harness does not open the sheet.

- **No harness command.** `screenshot` has no Dealers screen. `/dealers` is not a screenshot route. Do not report Dealers verified because New loaded.
- **The sheet is outside the app.** A green New or Browse run does not prove the tab press.

## Gotchas

- The tab never becomes the selected tab. A check that waits for Dealers to be selected will hang.
- `/dealers` is not "This page is not on Graham." It redirects to New.
- The sheet is a Google spreadsheet. The harness does not fetch it.
