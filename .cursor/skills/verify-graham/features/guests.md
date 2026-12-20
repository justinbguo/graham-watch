# Guests

A signed-out visitor is the only kind of buyer. Opening a card records one event, `dealer_click`, through `log_guest_events`, with the country and the kind of device when the request has them. The same browser keeps the same guest id in `graham.guest.key`. Saving a watch stays on the device and is not an event. The operator console still lists those devices.

## Sub-features

- `dealer-click`: the only event the app sends. It fires when a card opens the dealer's page, from New, Browse, or Wishlist.
- `guests screen`: heading `Guests` in the operator console. One row per device, last seen first. `Show operators` is off until pressed. An unclaimed row has `This is me`. A claimed row is a badge that reads `Claimed` or `Operator`. Sessions are newest first.
- `this is me`: the button on an unclaimed row. It claims that device for the signed-in operator and does not take a claim that already belongs to someone else.

## How to get to it (user POV)

The Guests screen is the operator console, not a buyer tab. From the repo root, `npm run operator` starts Vite, usually at `http://127.0.0.1:5173`, after `npm run env -- local` has written `operator/.env.local`. Sign in with an operator account. The nav includes Guests, next to Refreshes. The empty list says `No guests yet.` The empty detail says `Pick a guest above to inspect their sessions and full event logs.`

On New, Browse, or Wishlist, press a card. That is the click the row should show.

## Driving it with control-graham

Preconditions:

- `up` has pointed the operator UI at the local stack by running `node scripts/env.mjs local`.
- The account is in the `operators` table. `seed` does not grant that. `npm run dealers -- operator <email>` does, and it must be the local stack.

- **The harness does not open the operator console or the Guests screen.** There is no `guests` subcommand. Do not report Guests verified because a New screenshot shows a card.
- **The card press is part of `verify-feed`.** That run opens the dealer page from a card. It does not assert a `buyer_events` row.
- **Rows are written by `log_guest_events`.** `npm run test:rls` on the local stack proves the guest RPC rules. The harness does not call that function.

## Gotchas

- A save is not in the guest log. It stays in `graham.saved` on the device.
- The guest id is `graham.guest.key`. The app has no sign-in, so nothing claims the id from the buyer side.
- Unclaimed rows older than 180 days are deleted on the nightly full refresh. A one-shop refresh does not delete them. The refresh does not seal a catalogue batch.
- Country comes from the `cf-ipcountry` header when it is two letters. `XX` and `T1` are stored as nothing. The log does not keep an IP, a user agent, a city, or a referrer. A local call often has no country, and that is still a pass.
- Operator devices are hidden until `Show operators`. The list badge reads `Operator` or `Claimed`. The detail title is the claimed name, or `Guest` plus the first 8 characters of the key. An operator's title is `Operator`, or `Operator` and the name in parentheses.
