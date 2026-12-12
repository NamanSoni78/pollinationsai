# Issue 309 — Discord Bots Non-Aborting `Promise.race` Timeout, Unbounded Axios Buffering, Default Redirects, and Uncancelled Publish Bodies

- **Severity:** Medium–High (socket/timer leaks, unhandled rejections, and memory exhaustion on shared 2 GiB Discord bot sandbox)
- **Affected:**
  - `apps/discord-bots/family/src-functional/api.ts`
  - `apps/discord-bots/catgpt/bot.ts`
  - `apps/discord-bots/opposite-prompt/bot.ts`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408` (2026-12-12)
- **Fix branch:** `solution309-discord-bots-axios-abort-and-response-caps` (`517b0ce`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/339

## Root Cause

1. `family/src-functional/api.ts` raced `axios.post()` against a raw `setTimeout` promise without passing `AbortController.signal` or clearing the timer, leaving stalled TCP connections open, leaking a 50s timer per call, and omitting `maxRedirects: 0` and `maxContentLength`.
2. `catgpt/bot.ts` and `opposite-prompt/bot.ts` called authenticated `axios.post()` and `axios.get(..., { responseType: "arraybuffer" })` without `maxContentLength` or `maxRedirects: 0`, and called `fetch(MEDIA_API)` in `publishImage()` without `redirect: "error"` or cancelling `response.body`.

## Safe Offline Verification (`$0` live spend)

- Offline `esbuild` transpile (`3/3` clean) + isolated `node --test` suite (`3/3` passing) verifying `AbortController` abort on timeout, `maxRedirects: 0`, `maxContentLength`, `redirect: "error"`, and `response.body?.cancel()`.

## Fix

- Replaced `Promise.race` in `family/src-functional/api.ts` with `AbortController` + `clearTimeout` in `finally`, plus `maxRedirects: 0` and `maxContentLength: 2 MiB`.
- Added `maxRedirects: 0` and `maxContentLength` (1 MiB text / 20 MiB image) to Axios calls and `redirect: "error"` + `response.body?.cancel()` in `finally` to `publishImage()` in `catgpt/bot.ts` and `opposite-prompt/bot.ts`.
