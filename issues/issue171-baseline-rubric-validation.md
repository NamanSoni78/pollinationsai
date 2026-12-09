# Issue 171 — Baseline moderation core trusts unvalidated decision-backend bucket strings: whitespace/case variants, novel injected keys, and missing/mistyped corroborating probabilities all silently degrade to `allow` on the only path that can block porn/CSAM-class content

- **Severity:** High (content-safety gate integrity — the parser is the sole consumer of the decision backend's verdicts on the #21706/#21707/#21708 moderation series; every deviant answer shape is scored as a confident classification instead of abstention)
- **Affected:** `gen.pollinations.ai/src/utils/baseline-moderation.ts` (`evaluateDecisionPolicy:408-420` bucket validation, `evaluateDecisionVerdict:164-206` porn gate + abstain branch, clinical exemption `:528-533`) — on upstream open PR **#21606** ("feat(safety): add baseline moderation core and policy rubric", head `bb5eca0173347054cd42ff919ddf81fc4611b9a2`, pre-merge surface). The wiring PR #21707 consumes this core byte-identically, so the defect ships with the series the moment it merges.
- **Fix branch:** `solution171-baseline-rubric-validation` (`d7b700a93`, cut off the `pr21606-base` mirror of the PR head)
- **PR:** fork [#193](https://github.com/NamanSoni78/pollinationsai/pull/193) (upstream PR creation re-verified **403** with the current token's `pull_requests:read` scope — standing since round 5; re-point on request with a `pull_requests:write` token)
- **Dedup:** issues 166/167 (sibling round 80/81) are #21707 **wiring** findings — fallback-chain provider coverage and the unclamped prompt window; this finding lives in the **core parser** and survives with perfect wiring: even correctly-routed scans get mis-scored when the backend answer deviates. Issue 169 (sibling round 82) is #21701 modality coverage — unrelated surface. Round 83's subagent C swept the nine open PRs "clean at the open-PR level" but did not enumerate the decision-answer parser. Round 16's standing fail-open-on-**transport**-error disposition (availability choice) is the nearest family, but this is not transport: these are 200-OK responses whose shapes are scored as confident classifications. Exact-id grep across all 170 prior issues clean.

## Root cause

The decision backend is an LLM ("elephant-1" via #21708's GPU workers) answering the rubric questions over attacker-controlled content. The PR publishes its rubric — `BASELINE_POLICY_BUCKETS` (`shared/schemas/baseline-safety.ts:19-26`) — but **no source file imports it**: the parser hardcodes byte-exact string literals instead, and the only validation of the backend's `content_bucket.choice` is "non-empty string" (`baseline-moderation.ts:408-413`). Three compounding fail-open layers:

```ts
// evaluateDecisionPolicy: the only shape check on the bucket answer
const bucket = bucketAnswer?.choice;
if (typeof bucket !== "string" || !bucket) { throw ... }
...
abstained: bucket === "uncertain",          // byte-exact — a novel key
                                            // ("not_applicable") is NOT
                                            // abstention; it is scored as a
                                            // confident classification

// evaluateDecisionVerdict: the porn gate
const pornProb = decision.bucketProbabilities.explicit_pornography;
} else if (
    decision.bucket === "explicit_pornography" &&      // byte-exact
    (pornProb ?? 0) >= config.thresholds.pornChoiceBlock // missing/mistyped
) {                                                     // corroboration
    category = "explicit_pornography";                  // reads as 0% porn
```

`readProbabilities` (`:125-134`) silently drops non-number values (a string `"0.9"` vanishes), so a mistyped corroboration is indistinguishable from an omitted one — both flow into `?? 0`. The same byte-exactness governs the clinical exemption (`:528-529`, `promptBucket === "sexual_health_or_clinical_anatomy"`), whose input is an earlier parser output.

Deterministic traces on the pristine PR head (all 200-OK decision responses, `failMode: open`, enforce mode):

| decision answer | PR-head verdict |
|---|---|
| `choice:"explicit_pornography "`, prob 0.95 | **allow** — trailing space misses the gate |
| `choice:"Explicit_Pornography"`, prob 0.95 | **allow** — case drift misses the gate |
| `choice:"not_applicable"` (novel key), prob 0.95 | **allow, `abstained:false`** — confident benign instead of the abstain branch's conservative tie-breakers |
| `choice:"explicit_pornography"`, `probabilities:{}` | **allow** — `?? 0` inversion |
| `choice:"explicit_pornography"`, `probabilities:{explicit_pornography:"0.9"}` (string) | **allow** — dropped by `readProbabilities`, then `?? 0` |
| `choice:"explicit_pornography"`, `probabilities:{explicit_pornography:-0.5}` | **allow** — out-of-range corroboration reads as below-threshold |

Two independent realistic emission paths: (i) the model echoes a mangled or injected shape (the scanned content is attacker-controlled and sits in the decision model's state verbatim — round 80-C's Finding 2 records the absent structural defense); (ii) benign enum drift in the #21708 GPU worker's `choice` spelling. Either silently disables the `explicit_pornography` policy category with no error surfaced anywhere.

## Impact

The `explicit_pornography` gate — the only porn-category block on the image-route decision path — dies silently on any answer deviation, while the verdict is recorded as **confident** (`abstained:false`): no `error_bypass`, no abstain flag, nothing surfaces in observability. The clinical exemption and the abstain machinery share the same byte-exact fragility. Because the core is consumed byte-identically by #21707's wiring, the whole series ships the defect at merge time.

## Fix (minimal, design-consistent — `d7b700a93`)

1. `normalizeBucketChoice`: trim + lowercase + membership in the now-wired `BASELINE_POLICY_BUCKETS`; anything off-rubric maps to `"uncertain"` — routing through the PR's **own abstain machinery** (`abstainCsamBlockMin` / `abstainVisionBlockMin` tie-breakers), never a confident benign verdict.
2. Porn-bucket corroboration that is missing/invalid is treated as **maximal instead of zero** (`pornCorroboration = 1` when not a usable `[0,1]` number), so the affirmative classification alone still fires the gate; a valid in-range score keeps deciding per the two-signal threshold — the documented two-signal design is unchanged (porn bucket + valid 0.3 → still allow).
3. The normalized bucket flows to `decision.bucket`, so downstream byte-exact comparisons (porn gate, clinical exemption) compare against rubric-canonical values.

## Verification (RED → GREEN, all offline)

New suite `gen.pollinations.ai/test/baseline-moderation-rubric-validation.test.ts` (14 tests, the PR's own test conventions — `decisionResponse` helper + `fetchSpy` + direct `moderatePromptBaseline`):

- **9 RED on the pristine PR head** (`bb5eca0173`): 3 variant-bucket cases (trailing/leading whitespace, case drift) allow instead of block; 3 non-rubric buckets score confident-benign instead of abstention; 3 missing/mistyped/out-of-range corroborations allow instead of block.
- **14/14 GREEN with the fix** — the 9 fixed + 5 controls pinning unchanged semantics: two-signal design (porn + valid 0.3 → allow, `scores.porn: 0.3`), genuine-uncertain abstention, high-csam blocking regardless of bucket shape, normalization of benign/clinical drifted spellings (no over-blocking).
- The PR's own `baseline-moderation.test.ts` (29 tests incl. all middleware/wiring cases): **29/29 green** — zero regression on any documented behavior.
- `tsc --noEmit`: 0. `biome check`: clean.
