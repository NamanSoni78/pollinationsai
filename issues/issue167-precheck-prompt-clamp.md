# Issue 167 — The wired image pre-check (upstream PR #21707) forwards the prompt UNCLAMPED to the decision worker: a megabyte-scale prompt deterministically overruns the 2.5 s decision timeout (or draws a worker 4xx/502), which the default open fail-mode swallows into an `error_bypass` verdict — the block decision a scanned window would have returned becomes a per-request, caller-controlled silent pass

- **Severity:** Medium-High (moderation-integrity: deterministic input-size inducer converts the enforce-mode verdict into a bypass; the 32k-char scan window the PR itself wrote — `MAX_TEXT_SCAN_CHARS` + `selectTextScanWindow` — exists only on `enforceTextBaselinePreCheck`, which has zero call sites on the PR)
- **Affected (upstream PR [#21707](https://github.com/pollinations/pollinations/pull/21707), stacked on #21706 — open, unmerged as of 2026-12-10):**
  - `gen.pollinations.ai/src/image/handler.ts` — `enforceImageBaselinePreCheck(c, originalPrompt, referenceImages)` passes the full prompt;
  - `gen.pollinations.ai/src/middleware/baseline-safety.ts` — `enforceImageBaselinePreCheck` → `moderatePromptBaseline(prompt, …)` with no window; `moderatePromptBaseline` (`gen.pollinations.ai/src/utils/baseline-moderation.ts:425-459`) catches every decision-worker error and, when `failMode === "open"`, returns `errorBypassVerdict` (`action: "error_bypass"`); `throwIfBlocked` throws only on `action === "block"`;
  - `resolveBaselineModerationConfig` (`baseline-moderation.ts:239-240`): `failMode = env.BASELINE_MODERATION_FAIL_MODE === "closed" ? "closed" : "open"` — **"open" is the default when unset**, and the shipped wrangler sets `BASELINE_MODERATION_FAIL_MODE = "open"` in all four env blocks (with `MODE = "off"` — the feature ships dark; the defect is in the code an operator turns on);
  - `evaluateDecisionPolicy` fetches with `AbortSignal.timeout(2500)` and `state = input.prompt` — the full unclamped string is the request body.
- **Fix branch:** `solution166-precheck-prompt-clamp` (`f51c08b5c`, **stacked on `solution165-precheck-fallback-provider-coverage`** — both findings live in the same pre-check function; branch prefix predates the renumber) — fork PR [#189](https://github.com/NamanSoni78/pollinationsai/pull/189) (base `solution165-precheck-fallback-provider-coverage`). Upstream PR creation remains 403-blocked (token scope, standing since round 5).
- **Dedup:** no filed issue covers the moderation PRs or any prompt-clamp/fail-open mechanism (`ls issues/` at 165). The no-deadline-fetch family (issues 4/20/51/125/146/149) is about *missing* deadlines — here the deadline **exists** (2.5 s AbortSignal) and the bug is that unbounded *input* deterministically trips it into a fail-open verdict. **Renumber:** drafted as issue 166; renumbered to **167** after the sibling consumed 165 and my own 166 (this round filed both) — branch/PR keep their prefixes per the round-3 precedent.

## Root cause

The PR's scan-window machinery (`MAX_TEXT_SCAN_CHARS = 32_000`, `selectTextScanWindow` keeping the last 32k chars) was written for the **text** pre-check — which the PR never wires to any route. The one path that *is* wired (the image pre-check on `/v1/images/generations` and `/v1/images/edits`) forwards `originalPrompt` whole. The image routes have no `bodyLimit` on their stacks, so a POST prompt is unbounded: a 2 M-char prompt is one request away. The decision worker (a vLLM `elephant-1` on a vast GPU) chews it past the 2.5 s `AbortSignal` — or answers 4xx/502 — and under the default open fail-mode that error becomes `error_bypass`, which `throwIfBlocked` ignores. The same request with the prompt clamped to the window gets its normal verdict. An unmoderated generation is therefore *deterministically purchasable with input size alone* — no token, no auth quirk, per-request reproducible.

## Safe repro (deterministic offline; live probes $0)

`gen.pollinations.ai/test/baseline-prompt-clamp.test.ts` (new, 3 cases, the PR's own `createBaselineApp` harness shape; the fetch mock returns a **block** verdict whenever the decision body's prompt is ≤ 32k chars, and a 500 worker-error whenever it is larger — simulating the real vLLM overrun), run against the pristine PR head, enforce mode, `FAIL_MODE` deliberately unset (the default):

1. **RED**: `expected 100000 to be less than or equal to 32000` — the full 100k-char prompt is forwarded to the decision worker.
2. **RED**: `expected 200 to be 422` — the identical content that gets **blocked** (422, `content_policy_violation`) in any clamped window returns **200 unmoderated** when oversized, because the worker error became `error_bypass`.
3. Control: normal-length prompt → 422 blocked (the wired path's intended behavior, unchanged).

With the clamp: **3/3 green**. No production request was made; the whole verification is the PR's own module imports with fetch mocks.

## Fix

`scanPrompt = prompt.length > MAX_TEXT_SCAN_CHARS ? prompt.slice(-MAX_TEXT_SCAN_CHARS) : prompt` in `enforceImageBaselinePreCheck` — the text path's own window convention — used for both the prompt decision call and the reference-image escalation context (`moderateImageBaseline`'s prompt). The HMAC input fingerprint stays on the full prompt (input identity unchanged); `recordBaselineVerdict` semantics unchanged. One semantic line + comment.

## Verification

- New suite: **2 RED on the PR head → 3/3 GREEN** with the clamp.
- The PR's own baseline suites (`baseline-moderation`, `baseline-safety-routes`, `safety`, `media-cache`): **91/91 green** with the clamp.
- `tsc --noEmit`: clean (gen package).
- Live-probe spend: **$0**; bounty key untouched.

## Residuals noted (below-gate, not filed)

- The window keeps the **last** 32k chars (the maintainers' own `selectTextScanWindow` convention) — content placed before the window is unread by the moderation scan; inherent to the PR's design, not introduced by the fix.
- The queue-saturation inducer (16 concurrent vision calls → 503 → `error_bypass` under the open fail-mode) and the >20 MB reference-image 413 → `error_bypass` shape remain reachable in enforce mode — policy-adjacent (the fail-open default itself is a documented operator choice: the env var is named `BASELINE_MODERATION_FAIL_MODE` and the wrangler pins "open"); recorded in the round-80 worklog for the maintainers' own review of the fail-mode default when they turn the feature on.
- `enforceTextBaselinePreCheck` (with its clamp) remains unwired — observation on the PR.
