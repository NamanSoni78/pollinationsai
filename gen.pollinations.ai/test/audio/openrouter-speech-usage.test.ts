import { UpstreamError } from "@shared/error.ts";
import { parseUsageHeaders } from "@shared/registry/usage-headers.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    generateOpenRouterGeminiSpeech,
    readOpenRouterSpeechUsage,
} from "../../src/routes/audio.ts";

const OPENROUTER_SPEECH_ENDPOINT = "https://openrouter.ai/api/v1/audio/speech";
const GENERATION_ID = "gen-123";
const TEXT = "hello openrouter speech";
const TEXT_BYTES = new TextEncoder().encode(TEXT).byteLength;
const PCM = new Uint8Array([0x01, 0x00, 0x02, 0x00]);

const opts = {
    modelName: "google/gemini-3.8-flash-tts:openrouter:ai-studio",
    upstreamModel: "google/gemini-3.8-flash-tts",
    text: TEXT,
    voice: "Kore",
    responseFormat: "pcm",
    apiKey: "test-openrouter",
} as const;

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

function speechResponse() {
    return new Response(PCM, {
        headers: { "x-generation-id": GENERATION_ID },
    });
}

function usageDoc() {
    return Response.json({
        data: {
            native_tokens_prompt: 5,
            native_tokens_completion: 120,
            total_cost: 0.001,
        },
    });
}

describe("readOpenRouterSpeechUsage", () => {
    it("gives every usage poll a per-attempt abort signal", async () => {
        vi.useFakeTimers();
        const fetchSpy = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(new Response(null, { status: 404 }))
            .mockResolvedValueOnce(usageDoc());
        const pending = readOpenRouterSpeechUsage(
            GENERATION_ID,
            "test-openrouter",
        );
        await vi.advanceTimersByTimeAsync(2000);
        await expect(pending).resolves.toMatchObject({
            promptTextTokens: 5,
            completionAudioTokens: 120,
        });
        expect(fetchSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(
            AbortSignal,
        );
    });

    it("rejects an oversized usage document instead of parsing it", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response("x".repeat(1024 * 1024 + 1)),
        );
        await expect(
            readOpenRouterSpeechUsage(GENERATION_ID, "test-openrouter"),
        ).rejects.toMatchObject({
            status: 502,
            message: /too large/,
        });
    });

    it("turns a malformed usage document into a clean 502", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response("{not json"),
        );
        await expect(
            readOpenRouterSpeechUsage(GENERATION_ID, "test-openrouter"),
        ).rejects.toMatchObject({
            status: 502,
            message: "OpenRouter returned invalid speech usage",
        });
    });

    it("stops after 30 polls and reports the terminal 502", async () => {
        vi.useFakeTimers();
        const fetchSpy = vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValue(new Response(null, { status: 404 }));
        const pending = readOpenRouterSpeechUsage(
            GENERATION_ID,
            "test-openrouter",
        ).catch((error) => error);
        await vi.advanceTimersByTimeAsync(120_000);
        const error = await pending;
        expect(error).toBeInstanceOf(UpstreamError);
        expect(error).toMatchObject({
            status: 502,
            message: "OpenRouter speech usage is not available",
        });
        expect(fetchSpy).toHaveBeenCalledTimes(30);
    });
});

describe("generateOpenRouterGeminiSpeech", () => {
    it("returns audio and usage headers on success", async () => {
        vi.useFakeTimers();
        let polls = 0;
        vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
            if (String(input) === OPENROUTER_SPEECH_ENDPOINT)
                return speechResponse();
            polls++;
            return polls === 1
                ? new Response(null, { status: 404 })
                : usageDoc();
        });
        const pending = generateOpenRouterGeminiSpeech(opts);
        await vi.advanceTimersByTimeAsync(2000);
        const response = await pending;
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe(
            "audio/pcm;rate=24000;channels=1",
        );
        expect(response.headers.get("x-generation-id")).toBe(GENERATION_ID);
        expect(parseUsageHeaders(response.headers)).toMatchObject({
            promptTextTokens: 5,
            completionAudioTokens: 120,
        });
    });

    it("settles the input bytes when usage polling never succeeds", async () => {
        vi.useFakeTimers();
        const fetchSpy = vi
            .spyOn(globalThis, "fetch")
            .mockImplementation(async (input) =>
                String(input) === OPENROUTER_SPEECH_ENDPOINT
                    ? speechResponse()
                    : new Response(null, { status: 404 }),
            );
        const pending = generateOpenRouterGeminiSpeech(opts).catch(
            (error) => error,
        );
        await vi.advanceTimersByTimeAsync(120_000);
        const error = await pending;
        expect(error).toBeInstanceOf(UpstreamError);
        expect(error.status).toBe(502);
        expect(error.billedUsage).toEqual({
            completionAudioTokens: TEXT_BYTES,
        });
        const pollCalls = fetchSpy.mock.calls.filter(([input]) =>
            String(input).includes("/api/v1/generation"),
        );
        expect(pollCalls).toHaveLength(30);
        expect(fetchSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(
            AbortSignal,
        );
    });

    it("settles the input bytes when a usage poll errors mid-flight", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
            String(input) === OPENROUTER_SPEECH_ENDPOINT
                ? speechResponse()
                : Response.json(
                      { error: { message: "boom" } },
                      { status: 500 },
                  ),
        );
        const error = await generateOpenRouterGeminiSpeech(opts).catch(
            (thrown) => thrown,
        );
        expect(error).toBeInstanceOf(UpstreamError);
        expect(error.billedUsage).toEqual({
            completionAudioTokens: TEXT_BYTES,
        });
    });

    it("rejects oversized PCM audio instead of buffering it", async () => {
        vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
            if (String(input) === OPENROUTER_SPEECH_ENDPOINT)
                return new Response("z".repeat(64 * 1024 * 1024 + 2), {
                    headers: { "x-generation-id": GENERATION_ID },
                });
            return usageDoc();
        });
        await expect(
            generateOpenRouterGeminiSpeech(opts),
        ).rejects.toMatchObject({
            status: 502,
            message: /too large/,
        });
    });
});
