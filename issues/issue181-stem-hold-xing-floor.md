# Issue 181 — Stem-separation wallet hold sized from the forgeable MP3 Xing frame count; a forged header admits ~$16–65 of unheld provider spend per request

- **Severity:** High (repeatable unheld provider spend on the paid `/alpha/audio/stem-separation` route; the hold gate that #21005 added to "block unaffordable long files up front" is fully defeated by a trivially craftable upload)
- **Affected:** `gen.pollinations.ai/src/audio/stem-separation.ts` — `stemRequestCost` sizes each attempt's hold from `stemInputSeconds`, which for Layer III **prefers `mp3DecodedSeconds`** (the Xing/LAME frame count embedded in the first frame); `wallet-hold.ts:242-252` admits any request whose balance covers `atLeast` and reserves `max(UNSIZED_HOLD, least)`. Upstream `pollinations/pollinations` main @ `e1ee75d21f` (introduced by `ce4c2edad1`, PR #21005, merged 2026-12-10).
- **Fix branch:** `solution181-stem-hold-xing-floor` — fork PR [#203](https://github.com/NamanSoni78/pollinationsai/pull/203)
- **Dedup & promotion note:** round 92 (this ledger) recorded this mechanism as below-gate residual #6 ("one bounded overdraft render; settle still charges truth") while treating `ce4c2edad1` as ledger issue 36's fix. Filed this round because (a) the defect is **in the new hold-side gate itself**, not the pre-#21005 state issue 36 covered; (b) the settlement does charge truth, but into a **negative balance on a disposable account** — uncollectible debt, exactly the farming channel the 29–30 Nov Quest-Pollen attack (upstream #21839, 26 farmed accounts) already demonstrated at scale; (c) the per-render bound is the max-bill of a 50 MB file — **~65 pollen at 32 kbps Layer III framing** (13,107 s), not ~16 (the 128 kbps case) — so "bounded" still means ~$65/request × free accounts; (d) the bypass is deterministic and reproducible offline (RED→GREEN below).

## Root cause

MP3 decoders — and ElevenLabs' separation pipeline, which meters decoded samples — read frames to EOF. The Xing/LAME header's frame count is **advisory metadata a caller can set to any value**. The settlement side of `handleStemSeparation` already knows this (its comment: "Upload headers (MP3 Xing, FLAC, Ogg, M4A) can under-report it, so never bill less than the output") and defends the bill with `billedSeconds = max(inputSeconds, outputSeconds)`. But the hold side (`stemRequestCost`) sizes `attemptCost = { atLeast: price(stemInputSeconds(file)) }` from the same under-reporting header — the two sides of #21005's fix disagree about whether the header can be trusted.

Attack shape: take any ≤50 MB MP3 and keep/rewrite the first frame's Xing frame count at a small value:

| | Value |
|---|---|
| Xing claim | 8 frames → 0.209 s |
| Hold `atLeast` (six-stem, 0.005/s) | **0.00105 pollen** |
| Admission requirement | ~0.001 pollen |
| Hold reserved | 0.25 pollen (`UNSIZED_HOLD`) or all that is left |
| True decode (50 MB @ 128 kbps) | 3,281 s |
| Settlement bill (`max(input, output)`) | **16.41 pollen** |
| True decode (50 MB @ 32 kbps Layer III) | 13,107 s |
| Settlement bill | **~65.5 pollen** |

Each render with a ~zero-balance disposable key converts ~0.25 pollen of reservation into ~$16–65 of ElevenLabs spend ($0.30/min six-stem) booked as negative balance. The account locks afterward (one shot per top-up) — the Quest-attack precedent shows disposable-account farming is the operative threat model, not honest overdraft.

## Safe repro (offline, deterministic, $0)

`test/stem-separation.test.ts` — "cannot shrink the stem-separation hold with a forged Xing frame count" (worker-level, vitest-pool-workers):

1. The shipped 0.25 s fixture MP3 carries a LAME Xing header claiming its own frame count. Concatenating **1 500 copies** keeps the first header (still claiming 0.25 s) while the bytes decode to ~6 minutes — no byte-level forgery needed, this *is* the attack file shape.
2. **RED on main:** a key with `packBalance: 0.01` — 8× the header's claim, 25× below the byte-implied floor — is **admitted** (200, ElevenLabs called).
3. **GREEN with the fix:** the same request is **402 before any provider call**; a funded key (0.3) still succeeds and settles normally.

Standalone arithmetic proof (this round's bundle, `poc/xing-hold-poc.mjs`): the platform-preferred duration on the crafted file is 0.25 s while `size × 8 / 320 000` = 51.56 s — the exact divergence the fix closes.

## Fix

`stemHoldSeconds` (new, hold-path only) floors the metadata duration by the **byte-count bound**: a Layer III stream of N audio bytes (ID3 tag bytes excluded via the extracted `id3TagLength` helper) cannot decode to less than `N × 8 / 320 000` s, because 320 kbps is the format's maximum bitrate.

- The hold for the 2 MB test file rises 0.00125 → 0.258 pollen; a 50 MB file reserves ≥ 6.55 pollen.
- FLAC, PCM WAV and other codecs that legitimately exceed 320 kbps keep their metadata duration (verified: the suite's `silentWav` cases are unchanged).
- The settlement side and `stemInputSeconds` (bill input leg) are **unchanged** — no legit file can be over-billed; the floor only ever raises the reservation.
- Residual, documented: the floor under-reserves by the ratio of the true bitrate to 320 kbps for funded accounts (a 128 kbps 50 MB file: hold 6.55 vs bill 16.4) — the platform's accepted precheck/settlement drift, now with the 200× forgeable gap closed and the ~zero-balance admission path blocked.

## Tests

1 new worker-level case (RED→GREEN as above). Suites: stem-separation 15/15, transcription family 22/22, `test/audio/` 28/28, `tsc --noEmit` clean. Live-probe spend: **$0** (deterministic offline).
