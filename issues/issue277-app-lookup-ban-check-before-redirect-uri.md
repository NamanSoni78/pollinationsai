# Issue 277 — `GET /api/app-lookup` Validates `redirect_uri` Before Owner Ban Check (Banned-Key & Allowlist Oracle)

- **Severity:** Low–Medium (unauthenticated information disclosure oracle for banned/deleted app owners' `pk_` keys and registered redirect allowlists)
- **Affected (`upstream/main` `4378408`):**
  - `enter.pollinations.ai/src/routes/app-lookup.ts:106-126`
- **Fix branch:** `solution277-app-lookup-ban-check-before-redirect-uri` (`03873da`, off `upstream/main` `4378408`) — **PR:** [#306](https://github.com/NamanSoni78/pollinationsai/pull/306)

## Root cause

`GET /api/app-lookup` checked `redirectUriMatchesAllowlist(redirectUri, allowlist)` and returned `{ found: false, error: "redirect_uri_mismatch" }` before calling `resolveAttribution(db, keyRow)` to verify that the key's owner exists and is not banned. For a banned or missing owner's `pk_` key, passing a non-matching `redirect_uri` returned `redirect_uri_mismatch` instead of `{ found: false }`, revealing both key existence and allowlist membership.

## Safe verification (offline; $0 live spend)

- Transpiled `enter.pollinations.ai/src/routes/app-lookup.ts` with `esbuild`.
- Executed offline `node --test` (1/1 passing) confirming `resolveAttribution(db, keyRow)` and the `!attribution.found` guard run strictly before `redirectUriMatchesAllowlist`.

## Fix

- Move `resolveAttribution(db, keyRow)` and its `if (!attribution.found) return c.json({ found: false as const });` check ahead of the `redirectUri` allowlist check, reusing `attribution.redirectUris`.
