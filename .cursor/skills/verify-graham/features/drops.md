# Follow and Drops

Nothing in the app follows a shop or shows a drop. The `notify-drops` function still writes one `drop_notifications` row per buyer per UTC day and posts one push when that buyer has a token. A follower with watches and no token is counted and gets no row. The nightly refresh does not call the function. The proof is the local function and the capture server.

## Sub-features

- `follow-shop`: the harness inserts `dealer_follows` for an approved shop. The app has no Follow control.
- `drop-after-follow`: a listing created after the follow is eligible. The shelf listing created before the follow is not.
- `notify-one`: one `drop_notifications` row per buyer per UTC day, and one push.
- `skip-no-token`: a follower with new watches and no device is counted as `noTokenWithListings` and gets no row.
- `unseen`: `unseen_drop_count` for the buyer is at least 1 after the notify. No screen shows it.

## How to get to it (user POV)

A buyer cannot. New, Browse, Wishlist, and Dealers are the tabs. Dealers opens the master sheet. There is no Messages row, no `/drops` feed, and no push deep link in the app. Opening `/messages`, `/drops`, or `/profile` shows `This page is not on Graham.`

## Driving it with control-graham

Preconditions:

- `doctor` reports the local API ready, `functions.runtimeExpoPushUrl` is `http://graham-push-capture:8799/push`, and `capture` is true.
- `seed` has run. Test Bench is approved and has the shelf listing `SHELF-1`. `buyer` has a push token. `quiet` does not.
- `reset-proof` has cleared today's `drop_notifications` for those two users and any previous `DROP-1` listings. `verify-drops` does this itself.

- **Follow.** Run `node .cursor/skills/verify-graham/control-graham.mjs follow buyer dealer`. JSON includes `dealerId` and `followedAt`. Repeat with `follow quiet dealer`.
- **List a watch after the follow.** Run `node .cursor/skills/verify-graham/control-graham.mjs import`. JSON `published` is 1 and `listings[0].reference` is `DROP-1`. This call does not use OpenAI.
- **Notify.** Run `node .cursor/skills/verify-graham/control-graham.mjs notify-drops`. The response `sent` is 1. `skipped.noTokenWithListings` is at least 1. `captured` has one message.
- **Read the row.** Run `node .cursor/skills/verify-graham/control-graham.mjs drops-status buyer`. `notifications` has one row, `title` `New watches`, `status` `sent`, `dealer_id` equal to the follow's `dealerId`, and `listing_ids` containing the imported id. `unseen` is greater than 0.
- **Read the skip.** Run `node .cursor/skills/verify-graham/control-graham.mjs drops-status quiet`. `notifications` is empty and `captured` is empty.
- **Whole flow.** Run `node .cursor/skills/verify-graham/control-graham.mjs verify-drops`. Exit 0. `report.json` and `notify.json` are still on disk after cleanup. The command does not start the web export.

The captured push title is `New watches`. The body is `1 new watch from Test Bench`. `data.kind` is `drop`, `data.dealerId` is the shop, and `data.dropNotificationId` is the row id.

## Gotchas

- A watch listed before the follow, including `SHELF-1`, is not a drop. Following Test Bench does not announce the shelf.
- A watch older than 14 days is not a drop. The seeded Goldfinger's catalogue is older than that window. Do not follow that shop in this proof.
- The push reads `drop_candidate_listings`, which keeps a watch only when `listing_on_deck` passes and `on_new` is true: active, unsold, at least one photo, an approved shop, and `listing_for_buyer`. Opening stock from a shop's first read is not a drop. `DROP-1` is brand Fixture, year 1968, with three photos on approved Test Bench and no stored case size. The fixture insert leaves `on_new` at its default true, so this proof still counts it.
- One row per buyer per UTC day. A second `notify-drops` the same day sends nothing and counts that buyer under `skipped.alreadyToday`. Run `reset-proof` before a second proof.
- No push token means no row. `quiet` can still have `unseen` greater than 0, because the count does not need a token. The skip is the absence of a row and a push, plus `skipped.noTokenWithListings`.
- The capture server must be the only push target. If `captured` is empty, the run failed even when the function returns `sent: 1`.
- `import` retries the fixture post up to four times when the local gateway returns 502 or 503, then waits three seconds between tries. Any other status fails immediately. A hosted function still refuses `action: "fixture"`.
- A database volume from an older checkout can still answer a dealers read while `notify-drops` returns 500 and `Could not find the function public.drop_candidate_listings(p_now)`. Reset with `supabase db reset --local` and run `up` again. Never pass `--linked`.
- Do not send the push to Expo. The local override is the capture server, and only when `SUPABASE_URL` is a local host.
