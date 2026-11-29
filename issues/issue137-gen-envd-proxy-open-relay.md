# Issue 137 — The envd proxy is an unauthenticated open relay to any E2B team and every Azure box in gen's group

- **Severity:** Medium-High (unauthenticated, unrate-limited relay through gen's egress to `sandbox.e2b.app` and Azure `adcproxy.io`, with caller headers forwarded verbatim; anonymous CPU/bandwidth amplifier on a production worker)
- **Affected:** `gen.pollinations.ai/src/routes/e2b.ts:987` (route mounted with no `auth()` and no `edgeRateLimit`), `gen.pollinations.ai/src/routes/azure-sandboxes.ts:633-655` (`proxyEnvd` forwards to any id that parses) — upstream `pollinations/pollinations` main @ `fd5c32219` (2026-11-29)
- **Fix branch:** `solution137-gen-envd-proxy-sandbox-ownership` (`a2396cc`, off `fd5c32219`) — fork PR [#153](https://github.com/NamanSoni78/pollinationsai/pull/153)
- **Dedup:** no filed issue mentions `proxyEnvd` or `/sandbox/*`; issues 33/90/97 cover E2B leases, the models-status/E2B edge limiter, and sandbox lifecycle, not the envd proxy's authorization. `git grep -l "proxyEnvd\|e2b-sandbox-id" issues/` returns no matches.

## Root cause

Every sandbox port is served through one Hono route:

```ts
.all("/sandbox/*", (c) => proxyEnvd(c, `${E2B_PATH}/sandbox`))
.route("/", sandboxApi(false, edgeRateLimit, auth()));
```

The sibling `/sandboxes` API is mounted with `edgeRateLimit` and `auth()`. The envd proxy gets neither, and `proxyEnvd` builds its target from the caller's `e2b-sandbox-id` header with no check that gen issued that sandbox:

```ts
const id = rawSandboxId(c.env, c.req.header("e2b-sandbox-id") ?? "");
...
const target =
    isAzureSandbox(id) && azureConfigured(c.env)
        ? `https://${sandboxHost(id, ENVD_PORT, azureDomain(c.env))}`
        : /^[a-z0-9]+$/.test(id)
          ? "https://sandbox.e2b.app"
          : null;
if (!target) return notFound(id);
const request = new Request(`${target}${rest}`, c.req.raw);   // method, body, ALL headers
const response = await fetch(request);
```

`c.req.raw` carries the caller's `Authorization`, `X-Access-Token` and cookies unchanged, and the response is streamed back with `Access-Control-Allow-Origin: *` (the app-level CORS policy).

The port host already closes this: `forwardPort()` runs `if (!(await madeByGen(env, sandboxID))) return notGens();` before touching envd (`e2b.ts:1322-1324`). `proxyEnvd` is the same envd surface with that one check missing.

## Impact

- **Any E2B team's sandbox is reachable through gen.** `e2b-sandbox-id: <any id>` → `https://sandbox.e2b.app/<caller path>?<caller query>`, with any method, body and headers, response readable cross-origin. No gen key, no E2B key, no rate limit.
- **Any Azure box in gen's group.** A UUID-shaped id becomes `https://<uuid>--49983.<region>.adcproxy.io`, i.e. another tenant's sandbox host.
- **Anonymous egress/CPU amplification.** Every request is a gen-funded outbound request; the route has no per-IP or per-key limit, so it is a free bandwidth and CPU amplifier on the production worker.

envd still validates the per-sandbox access token, so this is not a cross-tenant data read on its own; it is an open relay and an anonymous abuse path that every other sandbox surface explicitly refuses.

## Safe reproduction (deterministic offline; $0 live)

`gen.pollinations.ai/test/e2b.test.ts` — new test `the envd proxy serves only sandboxes gen made` (the existing E2B stub now answers `sandbox.e2b.app`):

```ts
const stranger = await SELF.fetch("https://gen.pollinations.ai/alpha/e2b/sandbox/health", {
    headers: { "e2b-sandbox-id": "stranger1", "e2b-sandbox-port": "49983" },
});
expect(stranger.status).toBe(404);
```

- **Unpatched `fd5c32219`:** the request is relayed and returns **200** with envd's body — the assertion fails (`expected 404, received 200`).
- **Fixed:** **404** and `fetch` is never called; a sandbox created through `POST /alpha/e2b/v2/sandboxes` still proxies (**200**, `envd says hi`).

Non-destructive live check (no key, no billing): `curl -i -X POST "https://gen.pollinations.ai/alpha/e2b/sandbox/health" -H "e2b-sandbox-id: notagen123" -H "e2b-sandbox-port: 49983"` — unpatched gen forwards it to `sandbox.e2b.app` (upstream 4xx/5xx from E2B), patched gen answers 404 without an upstream request.

## Fix (`solution137-gen-envd-proxy-sandbox-ownership`)

`proxyEnvd` takes an optional `authorize(sandboxID)` callback and refuses before building the upstream request:

```ts
if (authorize && !(await authorize(id))) return notFound(id);
```

and the route passes the existing ownership check:

```ts
.all("/sandbox/*", (c) =>
    proxyEnvd(c, `${E2B_PATH}/sandbox`, (id) => madeByGen(c.env, id)),
)
```

This restores parity with `forwardPort()`. Legitimate traffic is unchanged: every sandbox an SDK can name was created through gen, so `madeByGen` is true for it (`getSandbox` resolves both providers through the same `e2b()` helper). No new dependency on auth is introduced, so E2B SDKs that only carry their own envd token keep working.

## Verification

- RED on unpatched main: **1 failed** (`expected 404 to be 200` — the stranger id was relayed).
- GREEN with the fix: new test passes; full `test/e2b.test.ts` **39/39**.
- `npx tsc --noEmit` in `gen.pollinations.ai`: clean.
- Live probes: **$0** (offline integration test only).

## Notes for reviewers

- Adding `edgeRateLimit` here would also be reasonable, but it is not required for the security property and could throttle legitimate envd traffic (file reads, process starts); the ownership check is the minimal fix.
- Caller `Authorization`/`Cookie` are still forwarded after the check. That is now only reachable for gen-issued sandboxes, whose envd requires the caller's own token; stripping them anyway would be a harmless follow-up.
