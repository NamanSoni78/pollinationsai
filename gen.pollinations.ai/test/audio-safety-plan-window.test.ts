import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chunkPlanTextsForSafety } from "../src/routes/audio.ts";

// PR #22052 scans [input, instructions, negativePrompt, ...composition_plan
// strings] in a single applySafetyToInput call, but selectGuardrailInputs
// scans only the latest 25 parts / 50 000 characters per call — so >= 23
// non-empty plan strings (or >= 50 000 trailing plan characters) leave the
// core fields and early plan strings unscanned while X-Safety-Applied is
// stamped. The fix scans the core fields in their own call and chunks the
// plan strings so every chunk fits one guardrail window.

const source = readFileSync(
    new URL("../src/routes/audio.ts", import.meta.url),
    "utf8",
);

describe("chunkPlanTextsForSafety — every chunk fits one guardrail window", () => {
    it("splits more than 25 parts into <= 25-part chunks, preserving order", () => {
        const plan = Array.from({ length: 100 }, (_, i) => `part-${i}`);
        const chunks = chunkPlanTextsForSafety(plan);
        for (const chunk of chunks) {
            expect(chunk.length).toBeLessThanOrEqual(25);
            expect(chunk.join("").length).toBeLessThanOrEqual(50_000);
        }
        expect(chunks.flat()).toEqual(plan);
    });

    it("splits on the 50 000-character budget, preserving order", () => {
        const plan = Array.from({ length: 25 }, () => "x".repeat(3_000));
        const chunks = chunkPlanTextsForSafety(plan);
        for (const chunk of chunks) {
            expect(chunk.join("").length).toBeLessThanOrEqual(50_000);
        }
        expect(chunks.flat()).toEqual(plan);
    });

    it("keeps a single over-long part in its own chunk (existing semantics)", () => {
        const long = "y".repeat(60_000);
        const chunks = chunkPlanTextsForSafety([long, "short", "tail"]);
        expect(chunks.length).toBeGreaterThan(1);
        expect(chunks.flat()).toEqual([long, "short", "tail"]);
    });

    it("returns an empty chunk list for an empty plan", () => {
        expect(chunkPlanTextsForSafety([])).toEqual([]);
    });
});

describe("applySafetyToAudioFields scans core fields and plan strings separately", () => {
    it("issues the core-field call and the chunked plan calls", () => {
        const at = source.indexOf("async function applySafetyToAudioFields");
        expect(at).toBeGreaterThan(-1);
        const body = source.slice(
            at,
            source.indexOf("async function", at + 10),
        );
        expect(body).toContain("applySafetyToInput(c, coreTexts, safe)");
        expect(body).toContain("chunkPlanTextsForSafety(planTexts)");
        expect(body).toContain("applySafetyToInput(c, chunk, safe)");
        // the old single-call pattern must be gone
        expect(body).not.toContain("applySafetyToInput(c, texts, safe)");
    });
});
