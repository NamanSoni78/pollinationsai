import { afterEach, describe, expect, it, vi } from "vitest";
import { gen, readErrorText } from "./api.js";
import { setKeyOverride } from "./config.js";

const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setKeyOverride(undefined);
});

describe("send() default deadline", () => {
    it("fails a stalled API request with ApiError 408", async () => {
        setKeyOverride("test-only");
        vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
            nativeTimeout(Math.min(ms, 50)),
        );
        vi.stubGlobal(
            "fetch",
            (_url: string, init?: RequestInit) =>
                new Promise<Response>((_, reject) => {
                    init?.signal?.addEventListener(
                        "abort",
                        () => reject(init.signal?.reason),
                        { once: true },
                    );
                }),
        );

        await expect(gen("/test")).rejects.toMatchObject({
            name: "ApiError",
            status: 408,
            message: expect.stringContaining("Request timed out after 30000ms"),
        });
    });

    it("respects a caller-provided signal instead of the default deadline", async () => {
        setKeyOverride("test-only");
        const timeout = vi.spyOn(AbortSignal, "timeout");
        const controller = new AbortController();
        vi.stubGlobal(
            "fetch",
            (_url: string, init?: RequestInit) =>
                new Promise<Response>((_, reject) => {
                    init?.signal?.addEventListener(
                        "abort",
                        () => reject(init.signal?.reason),
                        { once: true },
                    );
                }),
        );

        const pending = gen("/test", { signal: controller.signal });
        const settled = await Promise.race([
            pending.then(() => "settled", () => "settled"),
            new Promise((resolve) => setTimeout(() => resolve("pending"), 150)),
        ]);
        expect(settled).toBe("pending");
        expect(timeout).not.toHaveBeenCalled();
        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    });

    it("caps error bodies at 8 KiB", async () => {
        setKeyOverride("test-only");
        const fetch = vi.fn(
            async () => new Response("E".repeat(100 * 1024), { status: 500 }),
        );
        vi.stubGlobal("fetch", fetch);

        const error = await gen("/test").then(
            () => {
                throw new Error("expected a 500");
            },
            (cause) => cause,
        );
        expect(error).toMatchObject({ name: "ApiError", status: 500 });
        expect(error.body.length).toBe(8192);
        expect(error.message.length).toBeLessThan(100 * 1024);
        expect(fetch).toHaveBeenCalledTimes(1);
    });
});

describe("readErrorText", () => {
    it("reads short bodies verbatim", async () => {
        const response = new Response("not ok", { status: 500 });
        expect(await readErrorText(response)).toBe("not ok");
    });

    it("stops reading at the 8 KiB cap and truncates the text", async () => {
        const response = new Response("E".repeat(100 * 1024), { status: 500 });
        expect((await readErrorText(response)).length).toBe(8192);
    });

    it("falls back to the legacy message when the read fails", async () => {
        const response = new Response("boom", { status: 500 });
        await response.text(); // consume the body so reading fails
        expect(await readErrorText(response)).toBe("Unknown error");
    });
});
