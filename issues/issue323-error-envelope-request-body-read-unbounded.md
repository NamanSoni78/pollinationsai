# Issue #323: The 5xx Error Envelope Buffers the Whole Request Body Unbounded and Ships It Untruncated — an Error-Path OOM That Runs Before Every `bodyLimit` Gate

- **Severity:** High (anonymous/low-credential availability — shared-Worker isolate kill via isolate memory exhaustion on the error path + full unredacted-bulk body exfiltration into the Tinybird `error_event` sink)
- **Affected:** `shared/observability/request-inputs.ts` (`requestBody`, :71-97 at base) and `shared/error.ts` (`toTinybirdErrorEvent` `request_inputs`, :761 at base — the only envelope field without a `truncateString` cap; `message`/`stack`/`upstream_body` are all capped at 2000/12000/16000 chars)
- **Base Commit:** `upstream/main` @ `437840881` (`chore: release SDK 5.1.0-alpha.50 and CLI 0.1.108 (#22023)`)
- **Fix Branch:** `solution323-error-envelope-request-inputs-cap` (`51af744cb6`, off `437840881`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/371
- **Dedup:** no registry entry names `collectRequestInputs` / `request_inputs` / the error-envelope body read. Closest families ruled out: #105/#110/#117/#180 (missing bodyLimit **mounts** on the 2xx request path — this is the error path, which no bodyLimit gates), #133 (zod issue-path JSON amplification — different allocation, different root cause), #266 (gen executor *snapshots of upstream responses*), #41/#48/#22 (error-content **redaction** — the blocklist exists and is preserved; bulk fields passing verbatim is a separate finding from reading the whole body at all), #255/#265/#271/#282 (fetch deadline families for other surfaces). Live `git ls-remote --heads` before push: no sibling branch touches these files.

## Root Cause

1. **Unbounded body read on the error path.** `handleError` → `emitServerError` (default `withInputs = true`) → `collectRequestInputs` → `requestBody()` reads the request body in full — `c.req.json()` / `c.req.formData()` / `c.req.text()` — with no byte cap of any kind. It runs whenever a 5xx fires **before the route handler (or any route-local `bodyLimit`) consumed the body**: the canonical production trigger is the API-key auth middleware's D1 lookup failing raw (D1 overload/refusal is a documented recurring production event — the repo built `d1-calls.ts` telemetry for it, citing the 2026-12-03 overload; `authenticateApiKeyRequest` rethrows raw D1 errors, and `app.onError(handleError)` is registered at `enter.pollinations.ai/src/index.ts` and in `gen`).
2. **Untruncated exfiltration.** `toTinybirdErrorEvent` serializes `request_inputs: stringifyRequestInputs(envelope.requestInputs)` — the one envelope field without a `truncateString` cap — so the whole body string rides the `error_event` ingest.

## Impact

POST any API-key-authenticated route (e.g. `POST /api/account/profile`, `/api/account/keys`, `/api/account/integrations` on enter) with `Authorization: Bearer <garbage>` and a large body (~100 MB platform cap; 128 MB isolate): while the D1 lookup refuses (overload), `handleError` buffers the whole body (raw string + parsed value + re-serialized `request_inputs` ≈ 2-3× body size) → isolate reset (error-1102 class), killing every co-hosted enter/gen request (auth/account/Stripe/OAuth). A few concurrent mid-size bodies (8-30 MB) also stack in the shared isolate. Secondary: the full body (bulk fields — prompts, manifests — pass `redactBodyFields` verbatim; only credential-*named* fields are redacted) is exfiltrated into Tinybird.

## Safe Repro (deterministic offline; $0 live spend)

`shared/observability/request-inputs.test.ts` (5 cases, plain vitest, Hono app driven via `app.fetch(req, env, ctx)` with a stub `waitUntil` capturing the Tinybird ingest):

- **RED on unpatched `437840881` — 4 failed / 1 passed:** a 1 MiB JSON body is fully buffered (no truncate marker, filler visible in the collected `body`); the stream tail is never cancelled; the Tinybird `error_event` ingest measured **1,049,990 chars carrying the whole body** (the exfiltration leg, byte-for-byte evidence); a non-JSON oversized text body likewise fully collected.
- **Controls (pass on both):** small JSON bodies still parse and redact (`api_key` → `[redacted]`); when the route already read the body through Hono the cached value is used (error-observability semantics unchanged).

## Fix

1. `request-inputs.ts` `readBodyBytes()` — bounded counting stream read capped at `MAX_REQUEST_BODY_BYTES = 64 KiB`; over-cap → `{"error":"request_body_truncated","bytes":<true total>,"limit":65536}` marker + `reader.cancel()` of the unread tail; already-consumed bodies (`c.req.raw.bodyUsed`) fall back to Hono's cached accessor (no new buffering); the bounded read buffers bytes, so multipart stays binary-safe and `formData` is rebuilt from the bounded buffer; redaction untouched.
2. `error.ts` — `request_inputs` now truncated like every other envelope field (`MAX_REQUEST_INPUTS_STRING_LENGTH = 16000`, matching the `MAX_UPSTREAM_BODY_LENGTH` convention).

## Tests

**GREEN with the fix: 5/5**; full `shared` vitest suite **839/839** (6 files, new suite included); `gen` regression `test/error-observability.test.ts` **55/55** (request_inputs redaction semantics preserved end-to-end); `tsc --noEmit` on `shared`: 74 errors = pristine-baseline 74, zero new.
