import { afterEach, describe, expect, it, vi } from "vitest";
import { setKeyOverride } from "./config.js";
import { fetchGen } from "./errors.js";

const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setKeyOverride(undefined);
});

describe("fetchGen default deadline", () => {
    it("fails a stalled generation request with ApiError 408", async () => {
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

        await expect(fetchGen("/image/test")).rejects.toMatchObject({
            name: "ApiError",
            status: 408,
            message: expect.stringContaining(
                "Request timed out after 300000ms",
            ),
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

        const pending = fetchGen("/image/test", {
            signal: controller.signal,
        });
        const settled = await Promise.race([
            pending.then(() => "settled", () => "settled"),
            new Promise((resolve) => setTimeout(() => resolve("pending"), 150)),
        ]);
        expect(settled).toBe("pending");
        expect(timeout).not.toHaveBeenCalled();
        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    });

    it("caps error bodies instead of buffering them whole", async () => {
        setKeyOverride("test-only");
        vi.stubGlobal(
            "fetch",
            async () => new Response("E".repeat(100 * 1024), { status: 503 }),
        );

        const error = await fetchGen("/image/test").then(
            () => {
                throw new Error("expected a 503");
            },
            (cause) => cause,
        );
        expect(error).toMatchObject({ name: "ApiError", status: 503 });
        expect(error.message.length).toBeLessThan(100 * 1024);
        expect(error.message).toMatch(/E{8192}/);
    });
});
