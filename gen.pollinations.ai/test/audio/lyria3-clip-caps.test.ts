import { parseUsageHeaders } from "@shared/registry/usage-headers.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateLyria3Clip } from "../../src/routes/audio.ts";

const log = {
    info: vi.fn(),
    warn: vi.fn(),
} as never;

const options = {
    prompt: "A short drum clip",
    responseFormat: "mp3",
    projectId: "lyria-test-project",
    accessToken: "test-access-token",
    log,
} as const;

function completedBody(data: string) {
    return {
        status: "completed",
        outputs: [{ type: "audio", mime_type: "audio/mpeg", data }],
    };
}

function fetchInit() {
    return vi.mocked(globalThis.fetch).mock.calls[0][1];
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("Lyria 3 clip upstream hardening", () => {
    it("bounds the interactions fetch with a 120s AbortSignal timeout", async () => {
        const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            Response.json(completedBody(btoa("ID3audio"))),
        );
        await generateLyria3Clip(options);
        // Pin the 120s upstream budget without waiting 120 seconds.
        expect(timeoutSpy).toHaveBeenCalledWith(120_000);
        const signal = fetchInit()?.signal;
        expect(signal).toBeInstanceOf(AbortSignal);
        expect((signal as AbortSignal).aborted).toBe(false);
    });

    it("rejects an oversized (>64 MiB) response body without parsing it", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(
                // Content-Length declares far more than the 64 MiB cap.
                new Uint8Array(8),
                {
                    headers: {
                        "content-length": String(65 * 1024 * 1024),
                        "content-type": "application/json",
                    },
                },
            ),
        );
        await expect(generateLyria3Clip(options)).rejects.toMatchObject({
            name: "UpstreamError",
            status: 502,
        });
    });

    it("maps malformed JSON to a clean 502 UpstreamError, not a SyntaxError", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response("not json at all {", {
                headers: { "content-type": "application/json" },
            }),
        );
        const failure = generateLyria3Clip(options);
        await expect(failure).rejects.toMatchObject({
            name: "UpstreamError",
            status: 502,
        });
        await expect(failure).rejects.not.toMatchObject({
            name: "SyntaxError",
        });
    });

    it("settles one completed clip the provider billed when audio is missing", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            Response.json({ status: "completed", outputs: [] }),
        );
        await expect(generateLyria3Clip(options)).rejects.toMatchObject({
            name: "UpstreamError",
            status: 502,
            billedUsage: { completionAudioTokens: 1 },
        });
    });

    it("does not settle when the provider never completed the clip", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            Response.json({
                status: "failed",
                outputs: [{ type: "audio", mime_type: "audio/mpeg" }],
            }),
        );
        await expect(generateLyria3Clip(options)).rejects.toMatchObject({
            name: "UpstreamError",
            status: 502,
            billedUsage: undefined,
        });
    });

    it("keeps the success path: bytes out, one audio token billed", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            Response.json(completedBody(btoa("ID3audio"))),
        );
        const response = await generateLyria3Clip(options);
        expect(new TextDecoder().decode(await response.arrayBuffer())).toBe(
            "ID3audio",
        );
        expect(response.headers.get("content-type")).toBe("audio/mpeg");
        const usage = parseUsageHeaders(response.headers);
        expect(usage).toMatchObject({ completionAudioTokens: 1 });
    });
});
