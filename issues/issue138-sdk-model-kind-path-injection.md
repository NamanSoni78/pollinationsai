# Issue 138 — SDK `models(kind)` / `audioTransform(operation)` interpolate a caller-controlled path segment with the app's Bearer key

- **Severity:** Medium-High (authenticated request forgery in the published `@pollinations/sdk`; a user-supplied model kind or operation reaches `/account/keys?/models`, `/account/balance`, `/account/usage?limit=1000` with the application's `Authorization: Bearer` and the response reflected to the caller)
- **Affected:** `packages/sdk/src/client.ts:1523-1527` (`models`), `:1468-1469` (`audioTransform`), reached through `packages/sdk/src/helpers.ts:348` (`getModels(kind)`) — upstream `pollinations/pollinations` main @ `fd5c32219` (2026-11-29)
- **Fix branch:** `solution138-sdk-model-kind-path-injection` (`7588dc3`, off `fd5c32219`) — fork PR [#154](https://github.com/NamanSoni78/pollinationsai/pull/154)
- **Dedup:** no filed issue covers `packages/sdk`; `git grep -l "packages/sdk\|@pollinations/sdk" issues/` returns no matches. Issue 102 is a key in an image URL in `news-mcp`, not SDK path handling.

## Root cause

Two exported methods build a URL by interpolating a value the caller chooses, then attach the client's credentials:

```ts
async models(kind?: ModelKind): Promise<ModelInfo[]> {
    const path = kind ? `/${kind}/models` : "/models";
    return this.getJson<ModelInfo[]>(`${this.baseUrl}${path}`);
}
```

```ts
return fetchWithTimeout(
    `${this.baseUrl}/v1/audio/${options.operation}`,
    { method: "POST", headers: this.getHeaders(), body: formData },
    ...
);
```

`ModelKind` and `AudioTransformOptions["operation"]` are TypeScript unions, so typed callers get compile-time safety — but the package also ships a browser/IIFE build (`unpkg`, `jsdelivr` fields in `package.json`) and is consumed from JavaScript, where no types exist. `getModels(kind)` forwards the value unchanged, and `models()`/`audioTransform()` never validate at runtime.

Because the value is placed before `/models` (or after `/v1/audio/`), a value containing `?` or `#` terminates the path and turns the rest into a query or fragment:

```
models("account/keys?")      -> GET /account/keys?/models
models("../account/keys?")   -> GET /account/keys?/models   (URL normalisation)
audioTransform("account/keys?") -> POST /v1/audio/account/keys?  (same primitive)
```

`getJson`/`fetchWithTimeout` attach `Authorization: Bearer <key>` and return the parsed body to the caller. An application that lets a user pick a model kind (a `?kind=` dropdown, a `models/<user input>` route) therefore reads its own account keys/balance/usage and hands the JSON to the user.

## Impact

- **Authenticated request forgery with the app's key.** The response is returned to the attacker, so this is a read primitive over the SDK's own credentials, not just a blind request.
- **Reachable from plain JavaScript**, where the union types provide no protection — the browser bundle is the documented CDN entrypoint.
- **Trivial to exploit**: a single string, no race, no special headers.

## Safe reproduction (deterministic offline; $0 live)

`packages/sdk/src/client.test.ts` — 7 new cases. With `fetch` mocked, on unpatched code:

```ts
await client.models("account/keys?");
// fetch was called with "https://example.test/account/keys?/models"
// and init.headers.authorization === "Bearer sk_test"
```

- **Unpatched `fd5c32219`:** all 7 cases reach `fetch` with the injected path (the test fails because the mock has no response).
- **Fixed:** each rejects with `{ code: "INVALID_INPUT", status: 400 }` and `fetch` is never called; valid kinds (`text`, `image`, `video`, `audio`, `3d`, `embeddings`) and operations (`voice-changer`, `voice-isolator`) behave exactly as before (pinned by the existing `it.each` cases).

Non-destructive live check (own key, no generation): `models("account/keys?")` returns the account's key list in the response body instead of a model list.

## Fix (`solution138-sdk-model-kind-path-injection`)

A single allowlist helper, used at both sinks:

```ts
const MODEL_KINDS = ["text", "image", "video", "audio", "3d", "embeddings"] as const;
const AUDIO_TRANSFORM_OPERATIONS = ["voice-changer", "voice-isolator"] as const;

function requirePathSegment(value: string, allowed: readonly string[], label: string): string {
    if (!allowed.includes(value)) {
        throw new PollinationsError(`${label} must be one of: ${allowed.join(", ")}.`, "INVALID_INPUT", 400);
    }
    return value;
}
```

```ts
const path = kind
    ? `/${requirePathSegment(kind, MODEL_KINDS, "Model kind")}/models`
    : "/models";
```

```ts
`${this.baseUrl}/v1/audio/${requirePathSegment(options.operation, AUDIO_TRANSFORM_OPERATIONS, "Audio operation")}`
```

The lists are the exact unions already exported from `types.ts`, so no valid call changes behaviour. The error uses the SDK's existing `INVALID_INPUT` / 400 contract, the same one `buildTextRequest` and `image()` already use for caller errors.

## Verification

- RED on unpatched main: **7 failed** (each case attempted the request; fetch mock received the injected path).
- GREEN with the fix: **7 passed**; full SDK suite **241/241**.
- `npx tsc --noEmit` in `packages/sdk`: clean.
- Live probes: **$0**.

## Notes for reviewers

- `encodeURI`-only would not be enough: `?` and `#` are legal path characters after encoding in some clients, and `..` segments are normalised by the URL parser. An allowlist is the only complete fix for a closed value set.
- `modelStatus`, `jobPath`, `deploySite` and the account helpers already `encodeURIComponent` or regex-validate their segments; these two were the only unvalidated concatenations in `client.ts`.
