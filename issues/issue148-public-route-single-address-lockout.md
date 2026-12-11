# Issue 148 — The public-route rate limit is one shared bucket per Cloudflare location, so a single unauthenticated address can lock every user out of sign-in, OAuth callbacks and CLI login

- **Severity:** Medium (availability; unauthenticated, cheap, and lasts as long as the attack runs)
- **Affected:** `enter.pollinations.ai/src/index.ts` — `PUBLIC_D1_ROUTES` (48–60) and the `/api/*` middleware (84–89) on upstream `pollinations/pollinations` main @ `1e69d2c18` (2026-12-06); production/staging `PUBLIC_ROUTE_RATE_LIMITER` 300/60 s vs `EDGE_RATE_LIMITER` 600/10 s (`enter.pollinations.ai/wrangler.toml`)
- **Fix branch:** `solution148-public-route-per-address-cap` (`f64ee04e0`, off `1e69d2c18`) — fork PR [#165](https://github.com/NamanSoni78/pollinationsai/pull/165)
- **Dedup:** no prior entry covers the public-route limiter. Closest filed classes: issue 9 (Discord OAuth state replay), issues 105/110 (Enter anonymous body limits), issue 142 (consent-link key lifetime). The device-code app bucket is a different mechanism and is *not* exploitable by one address (10/min per-address action cap vs 30/min app total), so it is left unchanged.

## Root cause

`PUBLIC_D1_ROUTES` caps each public route in total at one Cloudflare location before any D1 call, because "a per-IP limit does not stop a flood spread over many addresses":

```ts
const PUBLIC_D1_ROUTES = ["/api/device/code", "/api/device/info", "/api/app-lookup",
    "/api/x402/keys/", "/api/auth/callback/", "/api/auth/reset-password",
    "/api/auth/sign-in/social", "/api/auth/sign-out", "/api/auth/oauth2/", "/api/referral"];
...
if (route)
    await limit(c, "PUBLIC_ROUTE_RATE_LIMITER", route, 60, route);
```

The total is `simple = { limit = 300, period = 60 }` — 5 requests a second per route per location — while the per-address edge limit is `600 / 10 s`, i.e. **3,600 requests a minute per address**. The comment calls 300/min "far above its real traffic (a few requests a minute across the platform)", but it is 12× *below* what one address is allowed to send. The per-address limiter is keyed `ip:<address>` and the route limiter is keyed only by the route string, so the route bucket is shared by every user at that location.

An unauthenticated client therefore sends 300 requests in ~5 s (any string body works; no token or cookie is checked on these routes) and fills the bucket. Every other user at that location then receives `429 Too many requests` with `Retry-After: 60` on that route until the window empties — and because the attacker's own requests keep the bucket full, the lockout lasts as long as the attack. The per-address edge limit never interferes: 300 requests are 8% of one address's 60-second allowance.

## Impact

Per affected route, one unauthenticated address can deny the route to all users at a Cloudflare location for as long as it keeps sending 5 req/s:

- `/api/auth/sign-in/social` — every social sign-in (GitHub, Google, Discord) at that location.
- `/api/auth/callback/` — the OAuth callback that completes every GitHub link/sign-in.
- `/api/auth/oauth2/` — userinfo/token endpoints that registered apps re-check.
- `/api/device/code` — CLI login (`polli login`).
- `/api/app-lookup`, `/api/x402/keys/`, `/api/auth/reset-password`, `/api/auth/sign-out`, `/api/referral`.

No data or money impact: the impact is availability of authentication and app lookups. Severity Medium (an unauthenticated, trivially cheap, indefinite lockout of sign-in at a location).

## Safe reproduction (deterministic offline; $0 live)

`enter.pollinations.ai/test/public-route-rate-limit.test.ts` drives the **real worker** (`worker.fetch`) with production-shaped fixed-window limiters and D1 stubbed:

```ts
// 300 attacker requests from 203.0.113.7 to /api/auth/sign-in/social, then one from 198.51.100.42
expect(victimStatus).not.toBe(429);
expect(attackerStatus).toBe(429);
```

- **Unpatched `1e69d2c18`:** `AssertionError: expected 429 not to be 429` — the victim is refused by the bucket the attacker filled; the attacker's 300th request was *not* refused.
- **Fixed:** the attacker is cut off at its own 120/min cap (429) and the victim is served.
- Two more tests pin the ordering (per-address cap refuses before the route total is consulted) and the internal-call path (no `CF-Connecting-IP` → per-address cap skipped, route total still applied).

`npx vitest run test/public-route-rate-limit.test.ts` → 3 passed; `test/device-auth.test.ts` → 43 passed; auth/OAuth/session/key subset → 123 passed. No live probe; spend $0.

## Fix (`solution148-public-route-per-address-cap`)

```diff
-        if (route)
-            await limit(c, "PUBLIC_ROUTE_RATE_LIMITER", route, 60, route);
+        if (route) {
+            const ip = getRealClientIp(c);
+            if (ip !== "unknown")
+                await limit(
+                    c,
+                    "PUBLIC_ROUTE_IP_RATE_LIMITER",
+                    `${route}|ip:${ip}`,
+                    60,
+                    route,
+                );
+            await limit(c, "PUBLIC_ROUTE_RATE_LIMITER", route, 60, route);
+        }
```

plus a `PUBLIC_ROUTE_IP_RATE_LIMITER` binding (`120 / 60 s`, namespaces 1060/1061) in production and staging, and the binding in `Env`.

- **120/min per address per route** is far above one visitor's real traffic (the code comment puts platform traffic at a few requests a minute) and well below the 300/min total, so one address can no longer fill the route bucket.
- The **route total is unchanged**: it remains the backstop against floods spread over many addresses, exactly as the original comment intends.
- Requests **without a client address** (gen's internal calls) skip the per-address cap; the route total still applies.
- The device-code app cap is unchanged: its 10/min per-address `ACTION_RATE_LIMITER` already sits below the 30/min app total, so one address cannot fill it.

---

**Fixed upstream (2026-12-11):** `aef5f1774` "count each address before a public route's shared total" (#21796) adds `PUBLIC_ROUTE_IP_RATE_LIMITER` at 30/min per address (`rateLimitAddress`, IPv6 /64) before the 300/min route total — the same design as this issue with a stricter limit. Fork PR #165 is superseded (closed).
