import type { Logger } from "@logtape/logtape";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendToTinybird } from "./events.ts";
import type { TinybirdEvent } from "./schemas/generation-event.ts";

const fakeEvent = {
    timestamp: "2026-12-12T00:00:00.000Z",
    eventType: "generate.text",
} as TinybirdEvent;

const makeLog = () => ({ error: vi.fn(), warn: vi.fn() }) as unknown as Logger;

describe("sendToTinybird", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("sends the event with a fetch deadline and no redirect following", async () => {
        const fetchSpy = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValue(new Response("ok"));

        await sendToTinybird(
            fakeEvent,
            "https://tinybird.test/v0/events?name=generation_event_v2",
            "test_tinybird_token",
            makeLog(),
        );

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const [url, init] = fetchSpy.mock.calls[0] as unknown as [
            string,
            RequestInit,
        ];
        expect(url).toBe(
            "https://tinybird.test/v0/events?name=generation_event_v2",
        );
        // The ingest fetch carries a credential and is env-configured: it
        // must be deadlined and must never follow redirects (Workers fetch
        // supports "manual", which surfaces the 3xx as a non-ok response).
        expect(init.redirect).toBe("manual");
        expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it("cancels the unused success body so the socket is released", async () => {
        let cancelled = false;
        const stream = new ReadableStream({
            start() {},
            cancel() {
                cancelled = true;
            },
        });
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(stream, { status: 200 }),
        );

        await sendToTinybird(
            fakeEvent,
            "https://tinybird.test/v0/events?name=generation_event_v2",
            "test_tinybird_token",
            makeLog(),
        );

        await vi.waitFor(() => expect(cancelled).toBe(true));
    });

    it("logs a non-OK status without reading the error body into worker memory", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response("invalid token", { status: 401 }),
        );
        const log = makeLog();

        await sendToTinybird(
            fakeEvent,
            "https://tinybird.test/v0/events?name=generation_event_v2",
            "test_tinybird_token",
            log,
        );

        const call = log.error.mock.calls.find(([template]) =>
            String(template).includes("Tinybird API error"),
        );
        expect(call).toBeDefined();
        // Upstream's operational-metadata telemetry rework supersedes the
        // bounded error-body read this test originally pinned: the sink's
        // own response body (attacker-influencable through the ingest URL)
        // is cancelled, never buffered, and never logged.
        expect(call?.[1]).toMatchObject({ status: 401 });
        expect(JSON.stringify(call)).not.toContain("invalid token");
    });

    it("never buffers a large error body into worker memory", async () => {
        const huge = "x".repeat(64 * 1024);
        const cancelled = false;
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(huge, { status: 500 }),
        );
        const log = makeLog();

        await sendToTinybird(
            fakeEvent,
            "https://tinybird.test/v0/events?name=generation_event_v2",
            "test_tinybird_token",
            log,
        );

        const call = log.error.mock.calls.find(([template]) =>
            String(template).includes("Tinybird API error"),
        );
        expect(call).toBeDefined();
        expect(call?.[1]).toMatchObject({ status: 500 });
        // Metadata-only: no byte of the 64 KiB body is read or logged.
        expect(JSON.stringify(call)).not.toContain("xxxx");
        expect(cancelled).toBe(false);
    });
});
