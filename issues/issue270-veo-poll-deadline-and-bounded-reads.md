# Issue 270 — Veo 3.1 Fast poll loop: attempt-count budget overshoots the claimed 3-minute cap (~40+ min hold), no fetch timeout, unbounded error reads

- **Severity:** Medium–High (per-request worker hold amplified by a slow/hung Vertex AI operation; paid operation held open far beyond budget)
- **Affected:** `gen.pollinations.ai/src/image/models/veoVideoModel.ts` — `pollVeoOperation` (lines 322–345 unpatched), generate POST (204–212, no signal)
- **Base:** upstream `pollinations/pollinations` main @ `4378408810` (2026-12-12)
- **Fix branch:** `solution270-veo-poll-deadline-and-bounded-reads` (`483c6a6`) — fork PR [#290](https://github.com/NamanSoni78/pollinationsai/pull/290)
- **Not a duplicate:** issue 72 covered post-paid *settlement* on failure throws for this fleet; issue 258 covered `imageDownload`/direct fetch timeouts; solution267 (sibling) pins *fal queue* URLs for kling/fluxMax — none touched the Vertex `predictLongRunning` poll loop's budget math.

## Root cause

```ts
const maxAttempts = 90; // 3 minutes max
let delayMs = 2000;
for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const pollResponse = await fetch(pollUrl, { ... });   // no AbortSignal
    if (!pollResponse.ok) {
        const errorText = await pollResponse.text();       // unbounded read
        ...
    }
    await sleep(delayMs);
    delayMs = Math.min(delayMs * 1.2, 30000);
}
throw UpstreamError.fromProvider(504, { message: "Video generation timed out after 3 minutes", ... });
```

The budget is *attempt-counted*, not time-based, but the backoff is exponential to a 30 s cap. Summing 90 sleeps: `2s + 2.4s + … + 30s` ≈ **2,000+ s (~40 minutes)**, not 3. The final error even claims "timed out after 3 minutes". While the loop holds, the worker stays occupied (Vertex bills the operation the whole time; the request is held open). The poll `fetch` has no `AbortSignal.timeout`, so one hung status POST blocks the loop far beyond any backoff math, and the non-OK branch reads the error body unbounded.

## Safe repro (non-destructive, offline)

Backoff math alone proves the mismatch (exact loop, run with `node --test`):

```js
let d = 2000, total = 0;
for (let i = 1; i <= 90; i++) { total += d; d = Math.min(d * 1.2, 30000); }
// total = 2,057,314 ms ≈ 34.3 min of sleep alone (+ 90 polls), vs the claimed 180,000 ms cap
```

- Unpatched: `total > 3 * 60_000` → assertion holds (bug reproduced).
- Patched deadline loop (`Date.now() + 180_000` break): stays within the claimed cap regardless of attempt count.

## Fix

- `deadlineMs = Date.now() + 3 * 60_000`; break the loop when exceeded — the wall clock, not the attempt count, enforces the documented budget.
- `signal: AbortSignal.timeout(30_000)` on the poll fetch (single hung POST can no longer stall the loop).
- Non-OK branch: `(await pollResponse.text()).slice(0, 2048)` — bounded error-body read.

## Verification

- RED→GREEN backoff/deadline test harness (offline, $0 live spend, bounty key unused).
- `git diff` scope: single file, `veoVideoModel.ts` only — no other models touched; kling/fluxMax (sibling solution267) untouched.
