# Issue 295: IPv6 `/64` Rate-Limit & Key-Guessing Bypass + IPv4-Mapped Bucket Collision

- **Severity:** High
- **Affected Files:**
  - `shared/client-ip.ts`
  - `shared/rate-limit.ts`
  - `shared/auth/api-key.ts`
  - `media.pollinations.ai/src/index.ts`
  - `enter.pollinations.ai/src/routes/device.ts`
- **Fix Branch:** `solution295-ipv6-rate-limit-and-key-guessing-prefix` (`2f81f61`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/317

## Root Cause

1. **`rateLimitAddress(ip)` IPv4-mapped collision & malformed-input crash (`shared/client-ip.ts`):** `rateLimitAddress()` checked `ip.includes(":")` without calling `stripIPv4MappedPrefix(ip)` first. Every IPv4-mapped IPv6 address (e.g., `::ffff:203.0.113.42` and `::ffff:198.51.100.7`) expanded to `0000:0000:0000:0000:...` and collapsed into the single shared bucket `0000:0000:0000:0000`. In addition, `expandIPv6()` computed `Array(8 - left.length - right.length)` without bounds checking, throwing `RangeError: Invalid array length` on malformed colon-separated strings.
2. **Full `/128` IPv6 keys across rate limiters and key-guessing defenses:** `shared/rate-limit.ts` (`edgeLimit`), `shared/auth/api-key.ts` (`verifyApiKey` `__key-guessing` cache & `INVALID_KEY_RATE_LIMITER`), `media.pollinations.ai/src/index.ts` (`checkCallerKey`), and `enter.pollinations.ai/src/routes/device.ts` (`device-code:ip:` and `DEVICE_POLL_IP_RATE_LIMITER`) keyed directly on the raw `cf-connecting-ip` `/128` address rather than `rateLimitAddress()`. Because standard IPv6 allocations are `/64` prefixes, rotating the lower 64 bits bypassed edge IP rate limits, invalid API key D1-flood blocks, and device-code IP limits on every request.

## Offline Verification

- **RED (pre-patch):** Bundled `shared/client-ip.ts` via `esbuild` and verified `rateLimitAddress("::ffff:203.0.113.42") === rateLimitAddress("::ffff:198.51.100.7") === "0000:0000:0000:0000"` and `rateLimitAddress("1:2:3:4:5:6:7:8::9")` threw `RangeError: Invalid array length`.
- **GREEN (post-patch):** `node --test` against bundled `shared/client-ip.ts` (`3/3` passing: IPv6 `/64` grouping, IPv4-mapped prefix stripping, malformed IPv6 safety), plus `esbuild` transpile validation across all 6 modified TypeScript files (`$0` live spend).

## Fix

- Updated `expandIPv6()` to guard against multiple `::` tokens or `8 - left.length - right.length < 0`, and updated `rateLimitAddress()` to call `stripIPv4MappedPrefix(ip)` first and slice `/64` only on valid 8-group IPv6 expansions.
- Applied `rateLimitAddress()` consistently in `shared/rate-limit.ts`, `shared/auth/api-key.ts`, `media.pollinations.ai/src/index.ts`, and `enter.pollinations.ai/src/routes/device.ts`.
- Added unit tests in `gen.pollinations.ai/test/client-ip.test.ts`.
