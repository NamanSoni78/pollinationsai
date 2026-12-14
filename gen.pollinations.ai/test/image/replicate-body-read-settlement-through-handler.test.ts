import { UpstreamError } from "@shared/error.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { syncImageEnv } from "../../src/image/env.ts";
import { throwImageError } from "../../src/image/handler.ts";
import { callQwenImageAPI } from "../../src/image/models/qwenImageModel.ts";
import type { ImageParams } from "../../src/image/params.ts";

/**
 * Route-level body-read settlement (issue 365): a paid Replicate prediction
 * whose artifact body read fails must surface `billedUsage` on the error the
 * image handler rethrows, because that is the only place settlement reads it
 * (`track.ts`: `error instanceof UpstreamError ? error.billedUsage`).
 *
 * The model-layer attach alone (PR #22661 / fork #391) is ineffective: the
 * raw TypeError carrier is re-wrapped by `throwImageError` into a fresh
 * UpstreamError that drops the property, so settlement still sees $0.
 */

const REPLICATE_PREDICTIONS =
    /^https:\/\/api\.replicate\.com\/v1\/models\/(.+)\/predictions$/;
const IMAGE_URL = "https://image.example.com/qwen-output.jpg";

const baseParams: ImageParams = {
    model: "qwen/qwen-image-2.1-turbo",
    width: 512,
    height: 512,
    dimensionsExplicit: false,
    seed: 42,
    safe: false,
    quality: "medium",
    image: [],
    transparent: false,
    reasoning: "balanced",
    audio: false,
    duration: 5,
};

/** SUCCEEDED prediction (provider billed), then an artifact GET whose body read fails. */
function succeedPredictionThenFailingBodyRead() {
    return vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (url, init) => {
            const href = typeof url === "string" ? url : url.toString();
            void init;
            if (
                REPLICATE_PREDICTIONS.test(href) ||
                href.includes("/v1/predictions")
            ) {
                return new Response(
                    JSON.stringify({
                        id: "pred-through-handler-test",
                        status: "succeeded",
                        output: [IMAGE_URL],
                        metrics: {},
                    }),
                    { status: 200 },
                );
            }
            if (href === IMAGE_URL) {
                return {
                    ok: true,
                    status: 200,
                    headers: new Headers({ "Content-Type": "image/jpeg" }),
                    arrayBuffer: () =>
                        Promise.reject(new TypeError("terminated")),
                    async json() {
                        throw new Error("no json");
                    },
                    async text() {
                        throw new Error("no text");
                    },
                } as unknown as Response;
            }
            return new Response("unexpected URL", { status: 404 });
        });
}

afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

describe("body-read settlement through the handler error path", () => {
    it("the raw body-read error carries billedUsage at the model layer (producer present)", async () => {
        syncImageEnv(
            { REPLICATE_API_TOKEN: "replicate-test-key" } as CloudflareBindings,
            ["REPLICATE_API_TOKEN"],
        );
        succeedPredictionThenFailingBodyRead();
        let error: any;
        try {
            await callQwenImageAPI("a cat", baseParams);
        } catch (err) {
            error = err;
        }
        expect(error).toBeInstanceOf(Error);
        expect(error?.billedUsage).toEqual({ completionImageTokens: 1 });
    });

    it("throwImageError preserves billedUsage when re-wrapping a raw carrier (settlement reads it here)", async () => {
        syncImageEnv(
            { REPLICATE_API_TOKEN: "replicate-test-key" } as CloudflareBindings,
            ["REPLICATE_API_TOKEN"],
        );
        succeedPredictionThenFailingBodyRead();
        let modelError: any;
        try {
            await callQwenImageAPI("a cat", baseParams);
        } catch (err) {
            modelError = err;
        }
        // The route's only exit for model errors: handler.ts catch → throwImageError.
        let surfaced: unknown;
        try {
            throwImageError(modelError);
        } catch (err) {
            surfaced = err;
        }
        expect(surfaced).toBeInstanceOf(UpstreamError);
        // track.ts settles exactly this property on exactly this error shape.
        expect((surfaced as UpstreamError).billedUsage).toEqual({
            completionImageTokens: 1,
        });
    });

    it("a plain raw error (no billedUsage) still re-wraps without inventing usage", () => {
        let surfaced: unknown;
        try {
            throwImageError(new TypeError("plain network failure"));
        } catch (err) {
            surfaced = err;
        }
        expect(surfaced).toBeInstanceOf(UpstreamError);
        expect((surfaced as UpstreamError).billedUsage).toBeUndefined();
    });
});
