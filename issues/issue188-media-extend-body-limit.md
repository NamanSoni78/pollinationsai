# Issue 188 — `POST /media/:id/extend` parses an unbounded JSON body before auth and before any size gate (unauthenticated memory DoS on the media Worker)

- **Severity:** High (availability; unauthenticated, trivially reproducible, kills the shared media isolate)
- **Affected:** `media.pollinations.ai/src/index.ts` — the `POST /media/:id/extend` middleware chain (`keyCheckRateLimit` → `validateInput("json", …)` → handler with `verifyOwnerKey`), upstream `pollinations/pollinations` main @ `68e6f82d5` (2026-12-11). The pre-auth parse order predates `c47eb24f8` (#21683), which rewired this exact validator line and added no cap.
- **Fix branch:** `solution188-media-extend-body-limit` (`158d16504`, off `68e6f82d5`) — fork PR [#214](https://github.com/NamanSoni78/pollinationsai/pull/214)
- **Dedup:** no prior entry covers this route's pre-auth parse. Issue 12 is the `/upload` JSON path (its `bufferedWireLimit`/`jsonMaxSize` gate applies to `POST /upload` only), issue 159 is auth on extend, and issues 100/105/106/160/180 are gen/Enter/MCP-gateway body-limit classes.

## Root cause

Hono's `validator("json")` reads and parses the whole body (`c.req.json()`), and the extend route mounts it before the handler that authenticates:

```ts
    keyCheckRateLimit,                                             // per-IP 50/10 s, no key needed
    validateInput("json", z.object({ storedAt: z.iso.datetime() })), // buffers + JSON.parse
    async (c) => {
        const auth = await verifyOwnerKey(c, "Extending media");    // auth only AFTER the parse
```

Nothing in front of the validator caps the body: `bodyLimit` is imported nowhere in `media.pollinations.ai/src/index.ts`. So any unauthenticated caller can make the media Worker buffer the platform's maximum request body and parse it as JSON before a credential is checked. The parse allocates roughly twice the body (buffered text plus the parsed value), so a ~64 MB body exceeds the 128 MB isolate limit (error 1102) and tears down the isolate serving every public media GET and gen's generation cache.

## Impact

Unauthenticated memory DoS on `media.pollinations.ai`. The per-IP limiter allows ~5 req/s, so an attacker can repeatedly kill the shared isolate while legitimate uploads and media reads on it fail. No data or money impact — availability of the media worker and the generation cache it serves.

## Safe reproduction (deterministic offline; $0 live)

`media.pollinations.ai/test/extend-body-limit.test.ts` drives the real Worker (`SELF.fetch`) with **no key**:

```ts
const body = JSON.stringify({ storedAt: "x".repeat(16 * 1024 * 1024) });
const res = await SELF.fetch(`${BASE}/media/abc/extend`, { method: "POST", ... body });
expect(res.status).toBe(413);
```

- **Unpatched `68e6f82d5`:** `extend(no key, 16 MiB): 400 {"error":"Invalid JSON body (storedAt): Invalid ISO datetime"}` — the whole body was parsed, with no key check reached. The sibling `POST /upload` refuses the same body with 413.
- **Fixed:** `extend(no key, 16 MiB): 413 Payload Too Large`; a small body still reaches the validator (400 naming `storedAt`).

`npx vitest run` in `media.pollinations.ai`: 114 passed (including the two new tests).

## Fix (`solution188-media-extend-body-limit`)

```ts
    keyCheckRateLimit,
    // The extend body is one datetime; refuse oversized bodies before the
    // JSON validator buffers and parses them, and before any key is checked.
    bodyLimit({ maxSize: 4096 }),
    validateInput("json", z.object({ storedAt: z.iso.datetime() })),
```

`bodyLimit` from `hono/body-limit` runs after the per-IP limiter and before the parse; 4 KiB is far above the single-datetime body the route accepts.
