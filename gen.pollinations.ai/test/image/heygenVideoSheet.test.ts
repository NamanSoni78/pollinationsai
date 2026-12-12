import { IMAGE_SERVICES } from "@shared/registry/image.ts";
import { describe, expect, it } from "vitest";

// fal's published heygen/heygen-video rates (checked 2026-12-13): $0.02/s at
// 480p and $0.035/s at 768p, after the $0.01/s promo ended 2026-10-31. The
// settlement is receipt-authoritative (`providerPriced` reads fal's live
// unit price and reported units), so a sheet below fal's current rate
// under-reserves every entry check, hold and quote for the same request.
describe("heygen/heygen-video-1 quotes fal's post-promo rates", () => {
    const model = IMAGE_SERVICES["heygen/heygen-video-1"];

    it("registers the video service", () => {
        expect(model).toBeDefined();
    });

    it("holds the 480p base at fal's current $0.02/s", () => {
        expect(model.cost?.completionVideoSeconds).toBe(0.02);
    });

    it("holds the 768p variant at fal's current $0.035/s", () => {
        expect(model.costVariants?.["768p"]?.completionVideoSeconds).toBe(
            0.035,
        );
    });

    it("offers only the resolutions fal prices", () => {
        expect(model.resolutions).toEqual(["480p", "768p"]);
    });
});
