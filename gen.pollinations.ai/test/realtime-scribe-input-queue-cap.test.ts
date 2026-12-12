import {
    createExecutionContext,
    env,
} from "cloudflare:test";
import { createTestApiKey, test } from "@shared/test/fixtures/index.ts";
import { afterEach, expect, vi } from "vitest";
import worker from "../src/index.ts";

type WebSocketResponse = Response & { webSocket?: WebSocket };

afterEach(() => {
    vi.restoreAllMocks();
});

const scribeTestEnv = {
    ...env,
    ELEVENLABS_API_KEY: "test-eleven-key",
};

async function fetchWorkerWithContext(
    path: string,
    init: RequestInit = {},
    bindings = env,
) {
    const ctx = createExecutionContext();
    const response = await worker.fetch(
        new Request(`https://gen.pollinations.ai${path}`, init),
        bindings,
        ctx,
    );
    return { response: response as WebSocketResponse, ctx };
}

/**
 * Mocks every outbound fetch except the ElevenLabs scribe connect, which
 * never settles. The queued-input window between "session.created" and the
 * upstream "open" is exactly the window the scribe queue is unbounded on
 * unpatched code.
 */
function stallScribeUpstream() {
    return vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (input, init) => {
            const request = new Request(input, init);
            if (request.url.includes("/v0/events?name=generation_event_v2")) {
                return new Response("", { status: 202 });
            }
            if (request.url.includes("public_model_stats.json")) {
                return Response.json({ data: [] });
            }
            return new Promise<Response>(() => {});
        });
}

function nextJsonMessage(socket: WebSocket): Promise<unknown> {
    return new Promise((resolve) => {
        socket.addEventListener("message", (event) => resolve(event.data), {
            once: true,
        });
    });
}

function nextClose(socket: WebSocket): Promise<CloseEvent> {
    return new Promise((resolve) => {
        socket.addEventListener("close", (event) => resolve(event), {
            once: true,
        });
    });
}

async function withStalledScribeSession(
    name: string,
    action: (client: WebSocket) => Promise<void>,
) {
    const fetchMock = stallScribeUpstream();
    const { key } = await createTestApiKey({
        name,
        pollenBudget: 1,
        user: { tierBalance: 0, packBalance: 1 },
    });
    const { response, ctx } = await fetchWorkerWithContext(
        "/v1/realtime?model=scribe-realtime",
        {
            headers: {
                Authorization: `Bearer ${key}`,
                Upgrade: "websocket",
            },
        },
        scribeTestEnv,
    );
    expect(response.status).toBe(101);
    const client = response.webSocket;
    if (!client) throw new Error("Expected downstream WebSocket");
    client.accept();
    const created = await nextJsonMessage(client);
    expect(JSON.parse(String(created)).type).toBe("session.created");
    await action(client);
    // The stalled upstream connect is registered on the execution context
    // via waitUntil and never settles, so the context cannot be awaited to
    // completion here; give it a moment to drain instead.
    await new Promise((resolve) => setTimeout(resolve, 100));
    return { client, fetchMock };
}

function appendEvent(byteLength: number): string {
    return JSON.stringify({
        type: "input_audio_buffer.append",
        audio: btoa("\0".repeat(byteLength)),
    });
}

test("scribe realtime bounds queued frames while the upstream connects", async () => {
    await withStalledScribeSession(
        "scribe-queue-frames",
        async (client) => {
            // 1030 frames exceeds the 1024-entry cap even though each frame
            // is tiny: unpatched code accepts every one without error.
            for (let i = 0; i < 1030; i++) {
                client.send(appendEvent(2));
            }
            const errorOrTimeout = await Promise.race([
                nextJsonMessage(client).then((m) =>
                    JSON.parse(String(m)),
                ),
                new Promise((resolve) => setTimeout(() => resolve(null), 2000)),
            ]);
            expect(errorOrTimeout).toMatchObject({
                type: "error",
                error: { code: "provider_error" },
            });
        },
    );
});

test("scribe realtime bounds queued bytes while the upstream connects", async () => {
    await withStalledScribeSession(
        "scribe-queue-bytes",
        async (client) => {
            // 17 x 512 KiB frames queue ~8.9 MiB of payload, above the
            // 8 MiB cap. Each JSON message stays under the platform's
            // 1 MiB per-WebSocket-message limit.
            for (let i = 0; i < 17; i++) {
                client.send(appendEvent(512 * 1024));
            }
            const errorOrTimeout = await Promise.race([
                nextJsonMessage(client).then((m) =>
                    JSON.parse(String(m)),
                ),
                new Promise((resolve) => setTimeout(() => resolve(null), 2000)),
            ]);
            expect(errorOrTimeout).toMatchObject({
                type: "error",
                error: { code: "provider_error" },
            });
        },
    );
});

test("scribe realtime closes the session after rejecting the queue overflow", async () => {
    await withStalledScribeSession(
        "scribe-queue-close",
        async (client) => {
            for (let i = 0; i < 1030; i++) {
                client.send(appendEvent(2));
            }
            const closedOrTimeout = await Promise.race([
                nextClose(client),
                new Promise((resolve) => setTimeout(() => resolve(null), 2000)),
            ]);
            expect(closedOrTimeout).not.toBeNull();
        },
    );
});

test("scribe realtime keeps accepting small in-flight frame bursts", async () => {
    await withStalledScribeSession(
        "scribe-queue-normal-burst",
        async (client) => {
            // A normal burst (100 small frames) stays under both caps and
            // must keep the session open while the upstream connects.
            for (let i = 0; i < 100; i++) {
                client.send(appendEvent(1024));
            }
            const errorOrTimeout = await Promise.race([
                nextJsonMessage(client).then((m) =>
                    JSON.parse(String(m)),
                ),
                new Promise((resolve) => setTimeout(() => resolve(null), 1000)),
            ]);
            expect(errorOrTimeout).toBeNull();
        },
    );
});
