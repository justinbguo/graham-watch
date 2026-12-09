---
name: verify-graham
description: "Drive Graham locally and prove the signed-out feed and wishlist. Covers the Expo web build, the local Supabase stack, and the operator-bot publish path. Use after a change to the app, the feed, import, or publish, before calling the work done."
---

# Verify Graham

Verification drives the Expo web export against one local Supabase stack: `project_id` `graham-watch`, API `http://127.0.0.1:54321`, web `http://127.0.0.1:8091`. Do not start a second stack.

Never call the hosted project `hbxgxtbtefpyutyqafoi`. The harness checks every URL and exits if that ref or any non-local host appears.

Read [features/README.md](features/README.md) before driving a feature.

## Launch

From the repo root, with Docker running and `npm ci` done. Playwright's Chromium is a separate download:

```bash
npx playwright install chromium
node .cursor/skills/verify-graham/control-graham.mjs up
```

`up` is ready when stdout is JSON with `"ok": true`, `"ready": true`, and `"url": "http://127.0.0.1:54321"`. It starts the database, auth, API, mailpit, and edge runtime, waits for a dealers read, and writes `.env.local` for the local stack. It skips Studio, realtime, imgproxy, logflare, vector, postgres-meta, and storage. It restarts a running stack whose edge runtime lacks the local operator secret.

`supabase start` does not migrate a database that already exists. If Buy says `buyer_feed` is missing, run `supabase db reset --local`, then `up`. Never pass `--linked` or a hosted database URL.

## Drive

Stdout is one JSON object. Progress is on stderr. Every command takes `--dry-run`, which prints the plan and changes nothing.

```bash
node .cursor/skills/verify-graham/control-graham.mjs up
node .cursor/skills/verify-graham/control-graham.mjs seed-feed
node .cursor/skills/verify-graham/control-graham.mjs web
node .cursor/skills/verify-graham/control-graham.mjs verify-feed
node .cursor/skills/verify-graham/control-graham.mjs verify-feed --label before
node .cursor/skills/verify-graham/control-graham.mjs verify-publish-resume
node .cursor/skills/verify-graham/control-graham.mjs cleanup
```

- `seed-feed` upserts three approved shops and one pending shop with 248 watches over 30 Pacific days, plus a sold watch, EUR and JPY prices, a null year, a null reference, and a long maker. It serves fixture photos from `shop-server.mjs` on `127.0.0.1:8799`.
- `web` exports the app into `.run/web` and serves it on 8091. A later run reuses the server while the export is newer than `src`.
- `verify-feed` runs `seed-feed`, exports this worktree, and opens a signed-out browser at 1440×900, 1280×720, and 390×844. It serves this worktree on 8093 or higher when another worktree holds 8091. `GRAHAM_WEB_PORT` picks the port. `npm run verify:feed` runs it. It exits 1 when any check fails.
- `verify-publish-resume` queues 241 catalogue rows for a pending shop and calls `operator-bot` import until the queue is empty. It checks that each call publishes at most two watches, that a gallery killed mid-copy is repaired, and that a watch with fewer than three photos stays off the feed. The edge runtime reaches `shop-server.mjs` as container `graham-catalog-shop` for photos and chat completions.

The eight `verify-feed` checks, each per viewport:

1. First paint is the grid under a day heading, four across at 1440 and 1280 and two at 390, with nothing in front.
2. Every card has maker, reference or model, year when known, and price.
3. Every photo's box matches its natural aspect within 1% and is not drawn above its pixel size.
4. No photo request carries a height, crop, or `resize=cover` parameter.
5. A card opens its `source_url` in a new tab, and `/listing/` is not a route.
6. One list: Pacific-day headings strictly descend, each card sits under its own day, and there is no view switch or sign-in control.
7. Inside a day, one shop's cards are contiguous, shops in `dealer_id` order, newest first. No call to `rank_buy_feed`, `latest_catalogue_batch`, or a taste function.
8. Two saves are the Wishlist, newest first, with no day headings.

## Evidence

Proof files live in `/opt/cursor/artifacts/verify-graham` when `/opt/cursor/artifacts` exists, otherwise `artifacts/verify-graham` at the repo root. `GRAHAM_EVIDENCE_DIR` overrides both. `verify-feed` writes `feed/<label>/verdict.json` and one PNG per viewport. The label is `after` unless `--label` names another. `verify-publish-resume` writes `publish-resume.json`. `cleanup` does not delete evidence.

## Cleanup

```bash
node .cursor/skills/verify-graham/control-graham.mjs cleanup
```

It sends SIGTERM to the web pid in `.run/state.json` only when that process is `web-server.mjs`, removes container `graham-catalog-shop`, and runs `supabase stop` in this repo. It does not kill processes by name.

## CI

The `feed verification` job in `.github/workflows/ci.yml` runs `up`, then `npm run verify:feed`, and uploads `artifacts/verify-graham/feed/`. `up` repairs an `iptables-legacy` FORWARD policy of DROP, which blocks traffic between containers on some Linux VMs. GitHub-hosted runners do not have that policy.
