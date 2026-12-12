# Issue 317 — Polli Discord Bot Unbounded `hourlyLimit` Map Leak, Dot-Segment Match in `splitImages`, and Unbounded `ask()` Reads / Default Redirects

- **Severity:** Medium–High (256 MB heap exhaustion + unintended root-path attachment fetch + redirect following on authenticated API calls)
- **Affected:** `apps/discord-bots/polli/context.js`, `apps/discord-bots/polli/bot.js`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution317-polli-bot-bounds-and-dot-segment-guard` (`e0a523e`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/357

## Root Cause

1. `hourlyLimit()` stored every seen user ID in a `Map` with no expiration pruning or entry cap inside Polli's 256 MB Node heap.
2. `splitImages()` matched `[A-Za-z0-9._-]+`, allowing `.` and `..` dot-segment paths on `media.pollinations.ai` to be extracted as image attachments.
3. `ask()` sent `Authorization: Bearer ${POLLINATIONS_API_KEY}` without `redirect: "error"` and buffered unbounded `response.text()` / `response.json()`.

## Safe Offline Verification (`$0` live spend)

- `node --test apps/discord-bots/polli/context.test.js` (`16/16` passing) + `node --check apps/discord-bots/polli/bot.js`.

## Fix

- Added expired-key pruning and `maxEntries = 10_000` ceiling in `hourlyLimit()`, filtered `.` and `..` segments in `splitImages()`, and added `redirect: "error"` plus streaming `readBoundedText()` (`4 KiB` error / `2 MiB` JSON with early `reader.cancel()`) in `ask()`.
