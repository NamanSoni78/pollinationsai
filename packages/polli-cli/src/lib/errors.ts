import { createInterface } from "node:readline/promises";
import {
    ApiError,
    paymentHint,
    readErrorText,
    requireKey,
} from "./api.js";
import { POLLI_CLIENT } from "./client.js";
import { BASE_URL, resolveApiKey } from "./config.js";
import { ExitSignal, getOutputMode, printError, printInfo } from "./output.js";

/** Default deadline for generation requests when the caller passes no
 * signal (5min, matching the SDK's text timeout). Generation can be slow,
 * but never unbounded. */
const GEN_REQUEST_TIMEOUT_MS = 300_000;

async function generationKey(): Promise<string> {
    const key = resolveApiKey();
    if (key) return key;
    if (
        getOutputMode() !== "human" ||
        !process.stdin.isTTY ||
        !process.stderr.isTTY
    ) {
        return requireKey();
    }

    const prompt = createInterface({
        input: process.stdin,
        output: process.stderr,
    });
    let answer: string;
    try {
        answer = await prompt.question("Not logged in. Log in now? [Y/n] ");
    } finally {
        prompt.close();
    }
    if (answer.trim() && !/^y(es)?$/i.test(answer.trim())) {
        throw new ApiError(401, "Login required. Run: polli auth login");
    }

    const { loginWithDeviceFlow } = await import("../commands/auth.js");
    return loginWithDeviceFlow();
}

export async function fetchGen(
    path: string,
    init: RequestInit = {},
): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${await generationKey()}`);
    headers.set("X-Polli-Client", POLLI_CLIENT);
    // Callers that pass their own signal keep full control of the request
    // lifetime; without one this deadline bounds the request and body read.
    const timeoutSignal = init.signal
        ? undefined
        : AbortSignal.timeout(GEN_REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
        response = await fetch(`${BASE_URL}${path}`, {
            ...init,
            headers,
            signal: init.signal ?? timeoutSignal,
        });
    } catch (error) {
        if (init.signal?.aborted) throw error;
        if (timeoutSignal?.aborted) {
            throw new ApiError(
                408,
                `Request timed out after ${GEN_REQUEST_TIMEOUT_MS}ms: ${BASE_URL}${path}`,
            );
        }
        throw error;
    }
    if (response.ok) {
        // Cached results are usually free, so they leave no usage row (#20612).
        if (response.headers.get("x-cache") === "HIT") {
            printInfo(
                "Served from cache. Usage history and model-use quests count billed requests only.",
            );
        }
        return response;
    }

    const body = await readErrorText(response);
    const message =
        paymentHint(response.status, body) ??
        `${response.status} ${response.statusText}: ${body}`;
    throw new ApiError(response.status, message);
}

export function exitWithError(error: unknown): never {
    if (error instanceof ExitSignal) throw error;
    printError(error instanceof Error ? error.message : "unknown error");
    throw new ExitSignal(1);
}
