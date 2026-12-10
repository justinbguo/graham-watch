---
name: repo-health
description: Audit Git etiquette, frontend and backend health, recent AI-generated changes, and safety risks in Graham, then deliver a plain-English health synopsis. Use when the user asks for a health check, repo audit, or wants to know if the project is safe and in good shape.
disable-model-invocation: true
---

# Repo Health Check

Run a read-only audit of the repository and recent work, then give a plain-English synopsis of whether everything is healthy and safe.

**Strict rule:** Do not edit files, commit, push, reset, start/stop Docker, or touch hosted Supabase during a health check. Report findings first; only fix things if the user asks.

## Environment notes

- The shell is zsh. Use `$?` after a pipeline, not `${PIPESTATUS[0]}`, or run the command without a pipe.
- `timeout` is not installed on macOS. Do not use it.
- Relative paths break after `cd`. Run from the repo root with `cd /Users/justin.guo/graham-watch` first.
- `npm run check:comments` diffs against `origin/main`. A stale local checkout shows lines that origin already removed. Fetch and re-run before reporting it as a failure.

## Checklist

Run these checks in order (parallelize read-only commands where possible):

### 1. Git etiquette & recent work
- Run `git fetch --no-tags origin` first. Stale refs make checks report old problems.
- Run `git status -sb`, `git branch -vv`, `git stash list`, and `git log --oneline -20`.
- If local `main` is behind `origin/main`, say so and recommend `git pull --ff-only`. Do not pull during the audit.
- If on a feature branch, check `git diff --stat origin/main...HEAD`. Also check `git diff --stat` for uncommitted work.
- Migration append-only check: run `git log --diff-filter=M --oneline -- supabase/migrations`. Any hit is an edit to an existing migration. Flag it, and check whether that migration was already on `origin/main`.
- Flag:
  - Dirty working tree or uncommitted work sitting directly on `main`.
  - Untracked temp/debug files, screenshots, or `.env*` files that should not be tracked.
  - Edited existing migrations (see above).
  - Unusually large or unfocused diffs that mix unrelated concerns.

### 2. Frontend health (Expo app + Operator UI)
- Run:
  - `npm run typecheck`
  - `npm run check:comments`
  - `node --test --experimental-strip-types scripts/refresh-run.test.mjs scripts/refresh-health.test.mjs scripts/deploy-functions.test.mjs scripts/listing-parse.test.mjs scripts/photo-url.test.mjs scripts/fx-rates.test.mjs scripts/repair-photos.test.mjs scripts/drops-select.test.ts scripts/fixture-import.test.ts scripts/check-comments.test.mjs src/lib/format.test.ts src/features/feed/rows.test.ts`
- If `operator/node_modules` exists, run inside `operator/`:
  - `npx oxlint --deny-warnings`
  - `npm test`
  Otherwise mark Operator UI checks as `Not run (operator/node_modules missing)`.
- CI coverage: every `scripts/*.test.*` and `src/**/*.test.*` file must be named in `.github/workflows/ci.yml`, or CI never runs it. Check with `git ls-files 'scripts/*.test.*' 'src/**/*.test.*'` and compare to the `ci.yml` list. Flag each missing file as Warn.
- Spot-check recently touched files in `src/`:
  - `src/app/**` stays routes-only (no direct Supabase client calls or business logic).
  - Components use tokens from `src/lib/design.ts` (no literal colors or raw sizes).

### 3. Backend health (Edge functions & Database)
- If `deno` is available, run:
  - `deno check --no-lock --config supabase/functions/deno.ci.json supabase/functions/import-listings/index.ts supabase/functions/send-inquiry/index.ts supabase/functions/inquiry-draft/index.ts supabase/functions/claim-dealer/index.ts supabase/functions/verify-application/index.ts supabase/functions/notify-drops/index.ts supabase/functions/operator-bot/index.ts`
  - `deno test --no-lock --config supabase/functions/deno.ci.json supabase/functions/`
  Otherwise mark Edge function checks as `Not run (deno not installed)`.
- Check if local Supabase (`http://127.0.0.1:54321`) is already running:
  - If running, run `npm run test:rls` and `npm run test:refresh-chunk`.
  - If not running, mark Database/RLS tests as `Not run (local Supabase not running)` — never claim they passed.
  - A `503` from `http://127.0.0.1:54321/storage/v1/` means the local storage container is missing. Avatar and storage checks fail for that reason alone. Report it as environment, not as a code bug. Suggest restarting the local stack (`npm run db:stop`, then `npm run db:start`) and re-running. Do not claim the fix works until it has run.

### 4. AI-code & safety review
Inspect the diff of recent commits and uncommitted changes for:
- **Security & data safety:** leaked secrets/keys, weakened RLS policies, `verify_jwt` disabled on any function other than `operator-bot`, or anon client doing privileged work.
- **Hidden complexity or half-finished work:** dead code, unused dependencies, swallowed errors, silent fallbacks, or leftover workarounds.
- **Doc drift:** routes, tables, edge functions, or workflows changed without updating `AGENTS.md`.

### 5. Cross-agent loose ends (worktrees, branches, and recent chats)
Catch work from other agent sessions that never made it to `origin/main`:
- Run `git worktree list` and, for every worktree path, check `git -C <path> status -sb` and `git -C <path> log --oneline origin/main..HEAD`.
- Run `git branch --no-merged origin/main` and `git log --branches --not --remotes --oneline` to find local commits or branches not yet on `origin/main` (including checkpoints left behind after a PR merged).
- Use `SearchConversations` (if available) to check recent chats in this workspace for tasks that were left uncommitted, unpushed, or only merged on a branch while local still has newer commits. Cross-check those claims against `origin/main` and list any loose ends.
- For each unmerged branch, run `git merge-base origin/main <branch>` and `git log --oneline origin/main..<branch>`.
  - If the merge base is older than `origin/main`, the branch was built on an old `main`. Warn. Checking it out or diffing whole trees against `origin/main` reverts newer `main` work. Sync it by applying only the branch's own diff from the merge base.
- Committed junk on unmerged branches: list files in `git diff --name-only origin/main..<branch>` that match `.runs/`, `.playwright-mcp/`, `*.png`, `*.log`, `.cursor/settings.json`, or a file over 2,000 lines with a "Generated by" header. Flag each one. Do not treat it as product code.
- Local-only changes to the same file on two branches: flag any path edited on more than one unmerged branch, since the two copies will conflict on merge.

## Output Format

Write for someone who did not hand-write every line of code. Define any jargon in plain English and explain what would actually break for a user.

```markdown
## Overall verdict: [Healthy | Needs attention | Unsafe / Broken]
[2–3 sentences in plain English summarizing the state of the repo and whether it is safe to keep building or ship.]

## Scorecard
| Area | Status | Summary |
| --- | --- | --- |
| Git etiquette | Pass / Warn / Fail | ... |
| Cross-agent loose ends | Pass / Warn / Fail | ... |
| Expo frontend | Pass / Warn / Fail / Not run | ... |
| Operator UI | Pass / Warn / Fail / Not run | ... |
| Edge functions | Pass / Warn / Fail / Not run | ... |
| Database & RLS | Pass / Warn / Fail / Not run | ... |
| Code safety & complexity | Pass / Warn / Fail | ... |

## What's broken or risky
- [Item with file path, why it matters, and what breaks]
(Or "Nothing blocking found.")

## What looks good
- [Short list of verified passing areas]

## Suggested next steps
1. [Most important action first]
```
