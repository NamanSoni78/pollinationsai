# Issue 151 — x402 per-image payment pilot (upstream PR #21422) reads and JSON-parses the entire unauthenticated request body when `content-length` is absent: keyless `Transfer-Encoding: chunked` POSTs pin gen isolate memory/CPU up to the platform body limit (issue-94 class, reachable without any API key)

- **Severity:** High (availability; **pre-auth** unbounded body buffering + JSON parse on the primary gen origin, keyless)
- **Affected (in flight, upstream PR #21422 @ its head; base mirror branch `pr21422-base` on this fork):** the pilot gate `x402ImagePayment` mounted **before** `auth()` on `/image/*` and `/v1/images/generations` — `gen.pollinations.ai/src/middleware/x402-image.ts`. The gate's body-size check only rejected requests whose `content-length` **header declared** more than 64 KiB and treated a *missing* header as zero:

  ```ts
  if (Number(c.req.header("content-length") ?? 0) > 64 * 1024) return false;
  const body = await c.req.raw.clone().json().catch(() => undefined);
  ```

- **Fix branch:** `solution151-x402-pilot-body-bound` (`9d0d408ff9`, off `pr21422-base`) — fork PR [#169](https://github.com/NamanSoni78/pollinationsai/pull/169) (base `pr21422-base`, so the PR diff is only this fix)
- **Dedup:** the pre-auth unbounded-body **family** is filed (issue 94 MCP gateway caps, issue 117 body-limit gate declared-header bypass, issue 140 e2b sandbox body cap) — but all previously-filed members sit **behind** an API-key requirement or on secondary origins. This instance is the same bug class on the **primary gen origin with no key at all**, inside not-yet-merged pilot code, so it needed its own branch off the PR head (the `solution150b` / `pr21461-base` precedent). Issue 117 is the closest sibling: it fixed the *declared-header* bypass in the general body-limit gate; the pilot gate re-introduced the *missing-header* variant pre-auth.

## Root cause

The x402 pilot needs to sniff the request body (to find the model name and check whether the caller offers payment) before authentication can run, because the whole point of the pilot is to serve callers who have no key. To "bound" that pre-auth sniff, the pilot checked the **declared** `content-length` header instead of bounding the actual read. A request with `Transfer-Encoding: chunked` carries no `content-length`, so `Number(undefined ?? 0) === 0` passes the check and `c.req.raw.clone().json()` **buffers and JSON-parses the entire body** — attacker-controlled length — inside the Worker isolate, with only the per-IP edge rate limit ahead of it.

## Impact

Any keyless client (botnet for IP diversity) can POST arbitrarily large chunked bodies to `/v1/images/generations` and pin isolate memory/CPU on the primary gen origin up to the platform body limit; isolate OOM (error 1102) kills co-located in-flight requests — a cross-tenant availability hit on the busiest origin, one bug class the fleet has already paid to fix three times behind auth.

## Safe reproduction (deterministic, offline; $0)

Reproduced offline against #21422's tree (mocked fetch, no production calls) by the discovering session and **re-verified this round (round 66, 2026-12-08)** before this report was filed:

- **RED (unpatched #21422 head):** keyless 256 KiB sizeless (`Transfer-Encoding: chunked`) POST naming the pilot model in its **last** JSON field → the whole body is parsed pre-auth → **402 payment offer** (proof the entire body was consumed before any auth). Keyless small sizeless POST → 402. Keyless POST declaring an oversize `content-length` → 401.
- **GREEN (with this fix):** the same 256 KiB sizeless POST → the gate stops after the first byte past 64 KiB → **401**, and the body is handed to the route intact; small sizeless bodies still reach the pilot → **402** (pilot function preserved); declared oversize → 401.
- Suite: **7/7 green** (4 tests from #21422 + 3 new) — re-run this round: `Test Files 1 passed (1), Tests 7 passed (7)`; `tsc --noEmit` exit 0; no live-probe spend (the bug is on a pilot not yet deployed to production, so no live surface exists).

## Fix

Read the body through a **bounded reader** instead of trusting the header (PR #169):

- a declared `content-length` beyond 64 KiB still skips the read early (cheap fast path);
- otherwise at most **64 KiB + 1 byte** is read pre-auth;
- whatever was read is replayed to the route **byte-for-byte** through a lazy stream (`c.req.raw` is rebuilt — the same wrap-and-replace pattern hono's `bodyLimit` uses), so the route sees exactly the body the caller sent, including bodies the pilot declines.

## Notes

- Discovered by a sibling audit session on 2026-12-07 (branch + PR #169 filed 12:44/13:58 UTC); the issue MD was left pending and **this round (round 66) completed it** after re-verifying the fix (7/7 tests, tsc clean) — no finding content changed, all credit to the discovering session.
- When upstream merges PR #21422, this fix should be rebased/merged alongside it; the `pr21422-base` mirror makes the PR diff reviewable in isolation until then.
