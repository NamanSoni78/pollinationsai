# Issue 186 — The no-success auto-unpublish (upstream #21843) fires on zero evidence: one manufactured week of free failing calls forces any public community model private

- **Severity:** High (competitor sabotage at near-zero cost: any public community model ≥7 days with last owner edit ≥7 days ago can be forced off `/models` — discovery, rewards and revenue stopped — and the attack repeats indefinitely)
- **Affected:** upstream open PR #21843 "feat: unpublish community models with no successful calls for two weeks" @ head `420e9cb35` — `enter.pollinations.ai/src/services/community-model-health.ts` (`noSuccessActions` unpublish branch), `shared/error.ts` (`remapUpstreamStatus`), `gen.pollinations.ai/src/text/errors.ts` + `communityEndpoint.ts` (remap application on the community path), `enter.pollinations.ai/observability/endpoints/model_route_health.pipe` (`errors_5xx` counts final caller-facing 5xx, default `traffic=all`).
- **Fix branch:** `solution186-community-unpublish-grace-evidence` (`3793a80638`, off the PR head) — fork PR [#212](https://github.com/NamanSoni78/pollinationsai/pull/212) (base `pr21843-base`, a mirror of the PR head).

## Root cause

The rule treats caller-facing final 5xx as evidence a public model is dead, but two properties make that evidence third-party-manufacturable and then let the kill complete with **no evidence at all**:

1. **Manufactured evidence is free and unattributed.** `remapUpstreamStatus` (`shared/error.ts:528-535`) maps upstream `429/401/403/404/409/410/524 → 502` and `408 → 504`; the community text path applies it (`text/errors.ts:68`) to whatever the owner's endpoint returned. So requests that merely trip the owner endpoint's own rate limit or its 300 s timeout become **final caller-facing 502/504**, which the `model_route_health` rollup counts as eligible failing calls for the model (`errors_5xx = countIf(is_final AND response_status >= 500)`, queried with default `traffic=all` — including the attacker's own calls). Failed calls carry no usage → no billing → the attack is free (free/Quest-eligible community models need no balance).
2. **The grace week needs nothing.** The unpublish branch (`community-model-health.ts:118-119` at the PR head) fires on `now - warnedAt >= 7d` with **no call requirement**; the doc comment and the PR's own test pin it: *"an empty window during the grace period neither clears the warning nor delays the unpublish"*.

The PR's mitigations (402 exclusion, ≥20-call warning threshold, 7+7 days, public-≥7-days, rename reset) guard against small-sample noise, not against adversarial evidence injection.

## Attack choreography (probe-verified offline against the PR head's rule)

Against a low/medium-traffic victim: **week 1** — send ~20+ requests that saturate the owner endpoint's rate limit/concurrency (upstream 429/408 → caller 502/504, counted eligible, unbilled); organic callers' and monitor probes' requests fail the same way, so `ok` stays 0 and the ≥20-call threshold is met → **warn**. The warning simultaneously hides the model from discovery (the pre-existing 80% rule), collapsing organic traffic. **Week 2** — the hidden model gets near-zero organic traffic; the grace week completes on **zero** calls → **unpublish** (cron 00:00–00:15 UTC). The owner must re-publish through the 3-hour pending delay, and the attack restarts. This is the platform's everyday failure mode weaponized (#21837's own body: 172–226 models hidden in one week).

Probe evidence: verbatim extraction of `remapUpstreamStatus` confirmed the mapping (`429→502, 408→504, 401/403/404/409/410/524→502`); the rule extracted verbatim into a standalone harness confirmed the timeline (healthy week → no action; 25 manufactured finals → warn; **zero-call** week → unpublish).

## Fix (one condition)

The grace window must itself carry eligible failing calls (`sample.calls > 0`) before the unpublish fires:

- **Genuinely dead endpoints still unpublish:** the community monitor keeps probing hidden models (`reliability=all`, `dueProbes` backoff topping out at 6 days), so its failing probes keep accumulating grace-window calls — the PR's own integration test (50 failing grace-window calls) passes unchanged.
- **Manufactured failures self-heal:** the moment a monitor probe succeeds, `ok > 0` clears the warning and the model relists; an attacker would have to keep the endpoint failing against the platform's own probes forever.

## Verification (RED → GREEN)

- **RED** (PR head): the corrected unit test fails — an empty grace window (`[]` or 402-only rows) unpublishes the model (1 failed).
- **GREEN** (with fix): `community-model-health.unit.test.ts` **9/9** — the "empty week" test rewritten to pin corrected semantics (empty window → warning stays; 3 failing grace-window calls → unpublish fires); `community-endpoint-price-delay.test.ts` **17/17** (full warn → unpublish → republish integration flow unchanged); `tsc --noEmit` clean, biome clean.

## Dedup

No prior ledger issue covers the auto-unpublish rule (the registry's issue37-family covers #21837's flapping fix, adjudicated below-gate by the same sweep; issue103 is quests standings). Found by subagent 92-D; main-agent re-verified the rule, the remap chain, and the monitor-probe backoff (probes on hidden models via `reliability=all`, `nextProbeAt` cap 144 h) before RED→GREEN.

## Notes for review

Two hardening legs were considered and deliberately left out as producer-side changes: excluding remapped upstream 4xx from the evidence would require an `upstream_status` column in `generation_event_v2` (producer + schema change), and a distinct-caller threshold (≥K `user_id`s) would block the 26-account quest-drain class (#21839) but changes the rule's semantics for low-traffic models. The one-condition fix closes the free-sabotage path without touching telemetry.
