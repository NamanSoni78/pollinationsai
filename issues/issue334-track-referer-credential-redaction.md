# Issue 334 — Raw, unredacted, unbounded `Referer` persisted into the generation-event analytics sink (credential disclosure, no TTL)

- **Severity:** High (API-key/credential disclosure into the analytics store with indefinite retention + per-event storage amplification and LowCardinality pollution)
- **Affected:** `gen.pollinations.ai/src/middleware/track.ts:1793-1797` (`extractReferrerHeader`), `enter.pollinations.ai/observability/datasources/generation_event_v2.datasource` (`referrer_url String`, `referrer_domain LowCardinality(String)`, no TTL)
- **Base commit:** `pollinations/pollinations` `main` @ `4378408`
- **Fix branch:** `solution334-track-referer-redaction-and-caps` (`44a0b90a2`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/386

## Root Cause

The API documents `?key=` authentication ("Please provide an API key via Authorization header (Bearer token) or ?key= query parameter" — `shared/error.ts:576`). Browser apps that follow that guidance put the key in their page URL, and the browser then sends that URL as the `Referer` header on every generation request. `extractReferrerHeader` persisted the header **verbatim**:

```ts
function extractReferrerHeader(request: HonoRequest): ReferrerData {
    const referrerUrl = request.header("referer") || undefined;
    const referrerDomain = referrerUrl && safeUrl(referrerUrl)?.hostname;
    return { referrerUrl, referrerDomain };
}
```

No credential redaction, no URL validation, no length cap — straight into `generation_event_v2.referrer_url` (plain `String`; only `error_event` has a TTL). Every `tinybird_read` consumer (Grafana admin Explore on the ClickHouse datasource, `tb-prod.sh`, any future pipe) can read users' API keys and third-party tokens (`?token=`, `?api_key=`, …) forever. Secondary impact: a hostile Referer (~16 KiB header cap) pollutes `referrer_domain LowCardinality(String)` with unlimited attacker-chosen hostnames and balloons per-event storage.

The org's own analytics privacy rule states the intended design (`shared/product-analytics.ts:9-18`: "the referrer hostname (never a path) … Values are length-capped"), and the hardened sibling already exists in-repo: `gen.pollinations.ai/src/routes/realtime.ts:767-782` applies `redactCredentialQueryParams(url)` before persisting. `track.ts` — the main generation-event writer — simply never got the same treatment. The existing regression test even pins the unredacted behavior verbatim (`referrerUrl: "https://example.com/app"`).

## Safe Offline Verification (`$0` live spend)

Isolated RED→GREEN in the repo's own test harness (`gen.pollinations.ai/test/tracking-observability.test.ts`, cloudflare:test environment, mocked fetch, captured Tinybird ingest body):

- **RED on pristine upstream/main:** new test sends `referer: https://app.example.com/callback?key=sk_TEST_SECRET_VALUE&state=ok` → the captured `generation_event_v2` ingest body **contains the raw secret** (`AssertionError: expected … not to contain 'sk_TEST_SECRET_VALUE'`, 2/2 new tests fail; 121 existing pass — the suite pins the leak).
- **GREEN with the fix:** `123/123` pass — `referrerUrl` becomes `https://app.example.com/callback?key=%5Bredacted%5D&state=ok`, `referrerDomain: app.example.com`, and a 300-char-path referer caps at exactly 256 chars.
- `tsc --noEmit` gen delta 0 (25 baseline errors both sides).
- Bounty key unused; strictly offline.

## Fix

Mirror the `realtime.ts` pattern in `extractReferrerHeader`: `new URL(referrerUrl)` → `redactCredentialQueryParams(url)` (already exported from `@shared/observability/request-inputs.ts`, redacts `key`/`token`/`api_key`/`access_token`/… query params to `[redacted]`) plus a 256-char cap; invalid referers now fail closed to `{}` instead of persisting raw garbage. The existing `https://example.com/app` assertion is preserved byte-identical.
