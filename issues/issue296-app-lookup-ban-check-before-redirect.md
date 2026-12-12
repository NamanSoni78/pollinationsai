# Issue 296: `app-lookup` Validates `redirect_uri` Before Owner Ban Check (Banned-Key & Allowlist Oracle)

- **Severity:** Medium–High
- **Affected Files:**
  - `enter.pollinations.ai/src/routes/app-lookup.ts`
- **Fix Branch:** `solution296-app-lookup-ban-check-before-redirect` (`bc7332c`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/318

## Root Cause

In `enter.pollinations.ai/src/routes/app-lookup.ts`, the unauthenticated `GET /api/app-lookup` route validated `redirect_uri` against the API key's metadata allowlist—returning `{ found: false, error: "redirect_uri_mismatch" }`—**before** calling `resolveAttribution(db, keyRow)` to check whether the key's owner exists and is not banned (`if (!user || isUserBanned(user)) return { found: false }`).

This created an unauthenticated oracle allowing callers to distinguish nonexistent/revoked `pk_` keys (`{ found: false }`) from keys belonging to banned or deleted owners (`{ found: false, error: "redirect_uri_mismatch" }` on non-matching `redirect_uri`), and to probe whether specific URLs belonged to a banned app's registered `redirect_uri` allowlist.

## Offline Verification

- **GREEN (post-patch):** Transpiled `enter.pollinations.ai/src/routes/app-lookup.ts` and `enter.pollinations.ai/src/routes/url-utils.ts` with `esbuild` and ran isolated `node --test` checks (`2/2` passing) verifying that `resolveAttribution()` and its `!attribution.found` guard execute strictly before `redirectUriMatchesAllowlist()`, while preserving `redirect_uri_mismatch` enforcement for active owners (`$0` live spend).

## Fix

- Moved `resolveAttribution(db, keyRow)` and its early `{ found: false }` return ahead of `redirectUriMatchesAllowlist(redirectUri, attribution.redirectUris)` in `enter.pollinations.ai/src/routes/app-lookup.ts`.
