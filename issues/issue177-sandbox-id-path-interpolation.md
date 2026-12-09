# Issue 177 — Every `polli sandbox` subcommand interpolates the raw user-supplied `<id>` into the authenticated gen URLs: `../../account/keys` normalizes on the wire into an authenticated DELETE against another gen route — authenticated request forgery (GET/POST/DELETE) under the stored account Bearer, past the command surface polli deliberately exposes

- **Severity:** Medium (authenticated request forgery confined to the key-owner's account, driven from the CLI's own agent boundary; same class as filed issue 138's SDK path injection, on the uncovered CLI-local surface)
- **Affected (upstream main `0d171a842b`):** `packages/polli-cli/src/commands/sandbox/e2b.ts` — `getSandbox` (`:48-49`), `killSandbox` (`:52-53`), `connectSandbox` (`:58-59`), `pauseSandbox` (`:76-77`), `sandboxLogs` (`:80-81`) all build `` `${E2B_PATH}/sandboxes/${id}` `` from the unvalidated `<id>`/`<ids...>` arguments of `commands/sandbox/index.ts` (`timeout :146-148`, `pause :166-167`, `logs :184-185`, `kill :206-211`). The sink attaches `Authorization: Bearer ${resolveApiKey()}` to every call (`lib/api.ts` `send()` → `fetch(`${baseUrl}${path}`)`).
- **Attacker model:** (a) a prompt-injected AI agent operating under the boundary the CLI itself advertises — `packages/polli-cli` `SKILL.md` pins `allowed-tools: Bash(polli *)` — or (b) any script/typo invoking `polli` with the user's credentials. WHATWG/undici normalizes dot-segments on the wire: `polli sandbox kill "../../account/keys"` fetches `GET/DELETE …/alpha/account/keys` with the Bearer (verified: `new URL(...).pathname === "/alpha/account/keys"`); `#` in an id truncates the path, `?` injects a query. Every gen route becomes reachable with the subcommand's fixed method — including destructive DELETEs on account routes polli deliberately exposes no command for.
- **The codebase's own intent, one command over:** `ssh.ts:116-119` (`proxy <host>`) validates the same ids — `id.replace(/\.polli$/,"")` then `/^[a-z0-9-]+$/` else `fail` — the validation simply was never applied to the other five sandbox sinks.
- **Fix branch:** `solution177-sandbox-id-path-validation` (`be2cf523d0`, off upstream main `0d171a842b`) — fork PR [#200](https://github.com/NamanSoni78/pollinationsai/pull/200) (base `main`; upstream PR creation remains 403, standing since round 5)
- **Dedup / lineage:** exact-id grep across issues 1–174 for `sandbox/e2b` / `commandExists` / `resolveHomePath` / polli-cli sandbox URLs → 0 matches. Nearest kin: issue 138 (SDK model-kind path injection — different package and sink), issues 33/140/97 (server-side E2B login/body-limit/limiter — server surface). Nothing covers the CLI-local sandbox URL construction.

## Root cause

The five e2b.ts helpers take the subcommand argument as a trusted route segment. `proxy`'s validation proves the ids are expected to be `[a-z0-9-]+`, but the helpers themselves never check, and the CLI's advertised agent boundary (`allowed-tools: Bash(polli *)`) makes the raw argument effectively attacker-influenced input rather than an operator's literal.

## Impact

- authenticated request forgery against arbitrary gen routes under the account's Bearer with a fixed method: `kill` → DELETE, `timeout`/`pause` → POST (fixed `{timeout}` or empty body), `logs`/`getSandbox` → GET;
- bypasses the command surface polli exposes on purpose (no command deletes account keys, but `polli sandbox kill "../../account/keys"` asks gen to);
- query/fragment injection into authenticated URLs (`sbx1?deep=…`, `sbx1#…`).

## Safe reproduction (deterministic, offline; $0)

New `sandbox id validation` suite in `index.test.ts`, mirroring the file's own conventions (`setKeyOverride("sk_test")`, stubbed global fetch, `sandboxCommand.parseAsync(args, { from: "user" })`):

1. **RED on main:** `polli sandbox kill "../../account/keys"` **resolves successfully** — the stubbed fetch is called with `…/alpha/e2b/sandboxes/../../account/keys`, i.e. the traversal id reaches the wire as an authenticated URL; nothing rejects it.
2. **GREEN with the fix:** `kill`/`pause`/`logs`/`timeout` with traversal (`../../account/keys`), query (`sbx1?x=2`) and fragment (`sbx1#end`) ids all reject with exit 1 and **fetch is never called** for them (only the valid `pause sbx1` call happens, and its URL matches `/alpha/e2b/sandboxes/[a-z0-9-]+(/connect|/pause|/logs)?`); stderr shows `Expected a sandbox id, got "…"`.

Live-probe spend **$0** (all offline through the repo's own vitest harness; the bounty key untouched).

## Fix (fork PR #200 — the proxy rule, at the sink)

`e2b.ts` gains the id check where every sandbox URL is built — `sandboxId(id)` enforces `/^[a-z0-9-]+$/` (E2B's IDs or Azure's UUIDs, exactly the shape `ssh.ts` checks for the same ids) and `fail`s otherwise, before any authenticated request is made. Five call sites wrapped (`getSandbox`, `killSandbox`, `connectSandbox`, `pauseSandbox`, `sandboxLogs`); `createSandbox`'s `templateID` travels in the JSON body, not the path, and needs no guard.

**Verification:** the suite above RED→GREEN; existing sandbox suites 23/23; full polli-cli suite **478 passed / 1 skipped** (pre-existing skip); `tsc --noEmit` 0; biome clean on both files. Recorded below-gate residual: `keys.ts:282,311` interpolate user `<id>` into URL paths unencoded while `my-models.ts` uses `encodeURIComponent` — same class, milder (server still authorizes), flagged for a follow-up sweep.
