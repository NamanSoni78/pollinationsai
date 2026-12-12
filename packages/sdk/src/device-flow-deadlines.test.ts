import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Pollinations } from "./client.js";

const deviceCode = {
    device_code: "dev",
    user_code: "ABCD",
    verification_uri_complete: "https://example.test/device",
    expires_in: 600,
    interval: 5,
};

const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);

/** A fetch that behaves like a stalled server: never settles unless the
 * request's abort signal fires (mirrors the CLI's auth.test.ts stub). */
function hungFetch(rejectWith = (init?: RequestInit) => init?.signal?.reason) {
    return (url: string, init?: RequestInit) => {
        if (url.endsWith("/api/device/code")) {
            return Promise.resolve(Response.json(deviceCode));
        }
        return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener(
                "abort",
                () => reject(rejectWith(init)),
                { once: true },
            );
        });
    };
}

describe("Pollinations.authorizeDevice default deadlines", () => {
    beforeEach(() => {
        // The 30s device-flow deadline shrunk to 50ms so real-timer tests stay fast.
        vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
            nativeTimeout(Math.min(ms, 50)),
        );
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("rejects a stalled device-code request with TIMEOUT/408", async () => {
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

        await expect(Pollinations.authorizeDevice()).rejects.toMatchObject({
            name: "PollinationsError",
            code: "TIMEOUT",
            status: 408,
            message: "Request timed out after 30000ms",
        });
    });

    it("rejects a stalled token poll with TIMEOUT/408 and passes a signal to fetch", async () => {
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
            calls.push({ url, init });
            return hungFetch()(url, init);
        });

        const auth = await Pollinations.authorizeDevice();
        await expect(auth.poll()).rejects.toMatchObject({
            code: "TIMEOUT",
            status: 408,
        });

        const tokenCall = calls.find((call) =>
            call.url.endsWith("/api/oauth/token"),
        );
        expect(tokenCall?.init?.signal).toBeInstanceOf(AbortSignal);
    });

    it("keeps polling and resolving when the auth server responds", async () => {
        let polls = 0;
        vi.stubGlobal(
            "fetch",
            async (url: string, _init?: RequestInit) => {
                if (url.endsWith("/api/device/code")) {
                    return Response.json(deviceCode);
                }
                polls += 1;
                if (polls === 1) {
                    return Response.json(
                        { error: "authorization_pending" },
                        { status: 400 },
                    );
                }
                return Response.json({ access_token: "sk_device" });
            },
        );

        const auth = await Pollinations.authorizeDevice();
        await expect(auth.poll()).resolves.toBe("sk_device");
    });

    it("applies no default deadline when the caller brings a signal", async () => {
        const timeout = vi.mocked(AbortSignal.timeout);
        const controller = new AbortController();
        vi.stubGlobal("fetch", hungFetch());

        const auth = await Pollinations.authorizeDevice({
            signal: controller.signal,
        });
        const poll = auth.poll();
        poll.catch(() => {});

        // The caller's own signal is handed to fetch untouched.
        expect(timeout).not.toHaveBeenCalled();
        controller.abort();
        await expect(poll).rejects.toMatchObject({ code: "CANCELLED" });
    });
});
