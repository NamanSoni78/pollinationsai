# Issue 275 — IPv6 `/64` Rate-Limit & Key-Guessing Bypass + `rateLimitAddress` IPv4-Mapped Prefix Collision

- **Severity:** High (rate-limit and D1 auth-read protection bypass for any IPv6 `/64` holder; shared-bucket false positives for `::ffff:` IPv4-mapped clients)
- **Affected (`upstream/main` `4378408`):**
  - `shared/client-ip.ts:31-53` (`expandIPv6`, `rateLimitAddress`)
  - `shared/rate-limit.ts:56` (`edgeLimit`)
  - `shared/auth/api-key.ts:302-308, 382-386` (`__key-guessing` cache and `INVALID_KEY_RATE_LIMITER`)
  - `media.pollinations.ai/src/index.ts:205-209, 241` (`checkCallerKey`)
  - `enter.pollinations.ai/src/routes/device.ts:290, 514` (`POST /code` and device-token poll IP limiters)
- **Fix branch:** `solution275-ipv6-rate-limit-and-key-guessing-normalization` (`be0a836`, off `upstream/main` `4378408`) — **PR:** [#304](https://github.com/NamanSoni78/pollinationsai/pull/304)

## Root cause

1. `shared/client-ip.ts` already defines `rateLimitAddress(ip)` to collapse IPv6 visitors to their `/64` prefix, yet `shared/rate-limit.ts`, `shared/auth/api-key.ts`, `media.pollinations.ai/src/index.ts`, and `enter.pollinations.ai/src/routes/device.ts` all keyed per-IP rate limiters and `__key-guessing` caches on the raw `/128` `cf-connecting-ip` header. Any IPv6 client holding a standard `/64` allocation can rotate interface identifiers on every request to evade `EDGE_RATE_LIMITER`, `EDGE_IP_RATE_LIMITER`, `ACTION_RATE_LIMITER`, `INVALID_KEY_RATE_LIMITER`, and device-flow IP limits.
2. `rateLimitAddress(ip)` itself did not call `stripIPv4MappedPrefix(ip)` or lowercase hex digits before slicing the first 4 IPv6 groups, causing `::ffff:<ipv4>` addresses to collapse into a single `0000:0000:0000:0000` bucket across unrelated IPv4 clients and allowing mixed-case IPv6 strings to split buckets.

## Safe verification (offline; $0 live spend)

- Transpiled all 5 modified TypeScript modules with `esbuild` (`0.28.2`).
- Executed offline `node --test` (3/3 passing) directly against transpiled `shared/client-ip.ts`: verifies `/64` prefix collapsing across differing interface IDs and hex case, `::ffff:` IPv4-mapped prefix unwrapping without cross-client collision, and preservation of plain IPv4 and `"unknown"`.

## Fix

- Call `stripIPv4MappedPrefix(ip)` and lowercase hex digits in `rateLimitAddress` / `expandIPv6` (`shared/client-ip.ts`).
- Normalize client IP keys with `rateLimitAddress(...)` across `shared/rate-limit.ts`, `shared/auth/api-key.ts`, `media.pollinations.ai/src/index.ts`, and `enter.pollinations.ai/src/routes/device.ts`.
