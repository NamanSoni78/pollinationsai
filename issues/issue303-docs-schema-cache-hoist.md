# Issue 303 — Enter docs schema route regenerates the whole OpenAPI spec per unauthenticated request (hono-openapi closure cache defeated by per-request handler construction)

- **Severity:** Medium–High (availability / unauthenticated CPU amplification on the enter control-plane worker)
- **Affected:** `enter.pollinations.ai/src/routes/docs.ts:17–28` (`openAPIRouteHandler` constructed inside the per-request route callback; no `Cache-Control` on the response)
- **Base:** upstream `pollinations/pollinations` main @ `4378408810` (2026-12-12)
- **Fix branch:** `solution303-docs-schema-cache-hoist` (`534e58ab14`) — fork PR [#326](https://github.com/NamanSoni78/pollinationsai/pull/326)
- **Not a duplicate:** issue 68 / `solution57-edge-rate-limit-coverage` (PR #80) fixed the **gen-side** OpenAPI routes (`gen.pollinations.ai/src/routes/docs.ts`: edge limiter + TTL cache for the enter/media schema fetches gen itself makes). The enter-side endpoint — hit directly (and by gen's service-binding fan-out on every `/openapi.json` request) — was never touched: no limiter was added there, and the per-request handler construction defeats the library's own memoization, which is a distinct root cause on a distinct file.

## Root cause

`hono-openapi@1.2.0`'s `openAPIRouteHandler(hono, options)` memoizes the generated spec in a closure variable:

```js
function openAPIRouteHandler(hono, options) {
  let specs;
  return async (c) => {
    if (specs) return c.json(specs);
    specs = await generateSpecs(hono, options, c);
    return c.json(specs);
  };
}
```

The memoization only works if the handler is constructed **once** and reused. Enter's `docs.ts` builds it inside the route callback instead:

```ts
.get("/open-api/generate-schema", async (c, next) => {
    const handler = openAPIRouteHandler(apiRouter, { ... });  // fresh closure per request
    return handler(c, next);
});
```

Every request gets a fresh handler with a fresh `specs` closure variable — the `if (specs)` fast path can never hit. Each unauthenticated `GET /api/docs/open-api/generate-schema` re-runs `generateSpecs` from scratch: a full walk of the enter `api` router (46 handlers in `account.ts` alone, ~37 zod `resolver()` schemas, ~60 `describeRoute` blocks across the mounted routes), each converted through `toJsonSchema`/`toOpenAPISchema`, then serialized.

Aggravators:
- **Unauthenticated** — the docs routes carry no auth middleware (only global cors/requestId/logger).
- **No `Cache-Control`** on the response (contrast `routes/well-known.ts`, which sets `public, max-age=3600` on its static metadata) — no CDN/browser caching either.
- **No dedicated rate limit** — the route is not in `PUBLIC_D1_ROUTES`; the only bound is the generic per-IP edge limiter (`rateLimit({ byIp: false })` → 600 requests/10 s per IP per location via the `cf-connecting-ip` branch in `shared/rate-limit.ts`), i.e. ~60 full regenerations/sec sustained per address, multiplied across addresses/locations.

## Safe repro (deterministic, $0, offline)

`enter.pollinations.ai/test/docs-schema-cache.test.ts` (workerd `cloudflare:test` pool) counts `Symbol.iterator` reads of `api.routes` — `generateSpecs()` iterates the router exactly once per call, so each read is one full spec generation:

- **RED on unpatched main:** 3 requests → **3 walks** (`AssertionError: expected 3 to be 1`).
- **GREEN with the hoist:** 3 requests → exactly **1 walk**; responses byte-identical across requests; `Cache-Control: public, max-age=3600` present.

Cross-checked against the actual shipped `hono-openapi@1.2.0` dist code in an isolated Node probe: current pattern → 3 walks per 3 requests; hoisted handler → 1 walk per 3 requests with cached-response identity.

## Fix

1. Hoist the handler construction out of the route callback into the `createDocsRoutes` closure — built once per deployment, exactly what the library's closure memoization is designed for (first request builds the spec, the rest reuse it).
2. Set `Cache-Control: public, max-age=3600` on the response so the edge can cache repeat hits.

Both are in `solution303-docs-schema-cache-hoist`; adjacent suites green (`docs-redirect` 6/6, `api-catalog-redirect`, `account-cache-headers` — 11/11 total), `tsc --noEmit` delta-free (202 pre-existing `@pollinations/ui` build-artifact errors on main, identical before/after).
