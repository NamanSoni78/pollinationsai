# Issue 312: Unbounded Remote Media Fetch & Shared-Sandbox Memory Exhaustion in Polli Discord Bot

- **Severity:** High
- **Base Commit:** `43784088` (`upstream/main`)
- **Affected Files:** `apps/discord-bots/polli/bot.js` (lines 90–111), `apps/discord-bots/polli/context.js` (lines 78–99)
- **Fix Branch:** `solution312-polli-discord-bot-bounded-attachments` (`21528ca1`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/347

## Root Cause
`bot.js` passed up to 10 LLM-emitted `media.pollinations.ai` URL strings directly to `discord.js` (`thread.send({ files })`), causing `discord.js` to fetch all 10 URLs concurrently with no streaming byte cap, no request timeout, no `image/*` `Content-Type` check, and default redirect following. On the shared 2 GiB Azure sandbox (`discord-bots-azure`), echoing links to large videos or binary blobs can exhaust memory and crash the bot. Additionally, the fallback at `bot.js:106–109` sent `images.join("\n")` without `splitReply()`, risking Discord 400 errors over 2,000 characters.

## Safe Verification (Offline Unit Tests)
Verified offline via `node --test apps/discord-bots/polli/context.test.js` (`16/16` passing, `$0` live):
- Non-`media.pollinations.ai` origins, `http:`, custom ports, `..` paths, and query strings are rejected with 0 `fetch` calls.
- `redirect: "error"`, `AbortSignal`, and `image/*` `Content-Type` checks are enforced.
- Oversized chunked streams trigger `reader.cancel()` early; aggregate batch byte cap rejects oversized multi-image batches.

## Fix
Added `fetchAttachment()` and `fetchAttachmentBatch()` in `apps/discord-bots/polli/context.js` (8 MiB/file, 20 MiB/batch sequential, 15s timeout, `redirect: "error"`, `image/*` only), updated `bot.js` to send bounded `Buffer` attachments, and routed fallback URL lists through `splitReply()`.
