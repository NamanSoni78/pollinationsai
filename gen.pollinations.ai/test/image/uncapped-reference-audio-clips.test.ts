// Issue 364: reference-audio clip counts are bounded for audio-capable video
// models even when their registry limit is unconfirmed (no maxReferenceAudios).
// Before the fix, happywan, happywan-prime and seedance-2.5-flash accepted
// arbitrary clip counts (verified 50 accepted on pristine upstream), and the
// full list was forwarded to Replicate/fal/Vercel.
import { ImageParamsSchema } from "../../src/image/params.ts";
import { describe, expect, it } from "vitest";

const clips = (n: number) =>
    Array.from({ length: n }, (_, i) => `https://example.com/${i}.mp3`);

const params = (model: string, audioCount: number) => ({
    model,
    reference_images: ["https://example.com/photo.jpg"],
    reference_audios: clips(audioCount),
});

describe("unconfirmed reference-audio limits (issue 364)", () => {
    it.each([
        "alibaba/happywan",
        "alibaba/happywan-prime",
        "bytedance/seedance-2.5-flash",
    ] as const)("%s is bounded to 10 clips without a confirmed limit", (model) => {
        // Up to the platform ceiling is accepted.
        expect(
            ImageParamsSchema.safeParse(params(model, 10)).success,
        ).toBe(true);

        // One over is rejected with the standard message.
        const result = ImageParamsSchema.safeParse(params(model, 11));
        expect(result.success).toBe(false);
        const issue = result.error?.issues?.[0];
        expect(issue?.message).toContain("at most 10 reference audio clips");

        // The pre-fix unbounded behavior (50 accepted) stays gone.
        expect(
            ImageParamsSchema.safeParse(params(model, 50)).success,
        ).toBe(false);
    });

    it("confirmed per-model limits are unchanged", () => {
        // seedance-2.0 stays at 3: 3 in, 4 out.
        expect(
            ImageParamsSchema.safeParse(params("bytedance/seedance-2.0", 3))
                .success,
        ).toBe(true);
        const rejected = ImageParamsSchema.safeParse(
            params("bytedance/seedance-2.0", 4),
        );
        expect(rejected.success).toBe(false);
        expect(rejected.error?.issues?.[0]?.message).toContain(
            "at most 3 reference audio clips",
        );

        // A confirmed limit below the ceiling still wins (lipsync = 1;
        // it takes no reference images, only the audio clip).
        expect(
            ImageParamsSchema.safeParse({
                model: "prunaai/p-video-2-pro-lipsync",
                reference_audios: clips(1),
            }).success,
        ).toBe(true);
        expect(
            ImageParamsSchema.safeParse({
                model: "prunaai/p-video-2-pro-lipsync",
                reference_audios: clips(2),
            }).success,
        ).toBe(false);
    });

    it("models without the reference_audios capability are untouched", () => {
        // minimax-h3-max's confirmed limit (3) still wins over the fallback:
        // 3 in, 4 out.
        expect(
            ImageParamsSchema.safeParse(params("minimax/minimax-h3-max", 3))
                .success,
        ).toBe(true);
        expect(
            ImageParamsSchema.safeParse(params("minimax/minimax-h3-max", 4))
                .success,
        ).toBe(false);

        // A model without the audio capability keeps rejecting clips
        // entirely (capability check, unchanged by the fallback).
        expect(
            ImageParamsSchema.safeParse(params("minimax/minimax-h3", 1))
                .success,
        ).toBe(false);
    });
});
