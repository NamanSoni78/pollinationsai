# Issue 311: Unauthenticated Single-Address Lockout of `GET /media` Public Galleries via Shared `LIST_RATE_LIMITER`

- **Severity:** High
- **Base Commit:** `43784088` (`upstream/main`)
- **Affected Files:** `media.pollinations.ai/src/index.ts` (lines 112–120, 1210–1213), `media.pollinations.ai/wrangler.toml` (lines 103–106, 201–204)
- **Fix Branch:** `solution311-media-list-per-address-rate-limit` (`85a8e641`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/346

## Root Cause
`GET /media?tag=<tag>` enforces only a shared location-wide `LIST_RATE_LIMITER` (`300 / 60s` on constant key `"list"`) behind `keyCheckRateLimit` (`50 / 10s` unkeyed or `100 / 10s` with dummy `?key=` values). A single unauthenticated IPv4 address can exhaust all 300/min gallery listing slots in ~30 seconds and lock out every other visitor at the Cloudflare PoP with `429`, mirroring the analogous `enter.pollinations.ai` single-address lockout fixed in commit `aef5f177`.

## Safe Verification (Offline Unit Tests)
Verified offline via `esbuild` bundle of `media.pollinations.ai/src/index.ts` + `node --test` (`2/2` passing, `$0` live):
- A single IPv4 visitor sending 350 requests is capped at 30/min before incrementing `LIST_RATE_LIMITER`, leaving the shared bucket at 30/300 so other visitors continue receiving `200`.
- IPv6 `/64` host-bit rotation shares the same `list:ip:<prefix>` bucket via `rateLimitAddress()`.

## Fix
Added `LIST_IP_RATE_LIMITER` (`30 / 60s`) to `media.pollinations.ai/wrangler.toml` (staging `1059`, production `1042`) and `Env`, and enforced it per `rateLimitAddress(cf-connecting-ip)` before `LIST_RATE_LIMITER` on `GET /media`.
