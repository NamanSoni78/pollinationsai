import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncImageEnv } from "../src/image/env.ts";
import { analyzeTextSafety } from "../src/image/utils/azureContentSafety.ts";

// [reland of issue 281] The union merge 01d89eee06 dropped the Azure
// Content Safety fetch hardening, leaving a mandatory, synchronous,
// per-request fetch on the image path with no deadline, no redirect
// refusal, and an `Ocp-Apim-Subscription-Key` sent along `redirect:
// "follow"` defaults. A stalled regional endpoint then holds every
// affected image generation open forever.
describe("azure content safety fetch hardening", () => {
    beforeEach(() => {
        syncImageEnv(env, ["AZURE_MYCELI_PROD_API_KEY"]);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("sends the analysis with a redirect refusal and an abort deadline", async () => {
        // Captured outside the stub: an assertion thrown inside it would be
        // swallowed by the production try/catch and look like a pass.
        let captured: RequestInit | undefined;
        const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
            captured = init;
            return new Response(JSON.stringify({ categoriesAnalysis: [] }), {
                status: 200,
            });
        });
        vi.stubGlobal("fetch", fetchMock);
        const result = await analyzeTextSafety("a sunny beach");
        expect(result.safe).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(captured?.redirect).toBe("manual");
        expect(captured?.signal).toBeInstanceOf(AbortSignal);
        expect((captured?.signal as AbortSignal | undefined)?.aborted).toBe(
            false,
        );
    });

    // The repro of the hang: the stub only settles when the caller's own
    // signal aborts. Without a deadline the promise stays pending forever
    // (the pre-fix behavior); with it the guard fails open in ~10 s.
    it("fails open within the deadline when Azure stalls", async () => {
        vi.stubGlobal(
            "fetch",
            (_url: string, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener("abort", () =>
                        reject((init.signal as AbortSignal).reason),
                    );
                }),
        );
        const startedAt = Date.now();
        const result = await analyzeTextSafety("a sunny beach");
        expect(Date.now() - startedAt).toBeLessThan(20_000);
        expect(result.safe).toBe(true);
        expect(result.formattedViolations).toBe("No violations detected");
    }, 20_000);
});
