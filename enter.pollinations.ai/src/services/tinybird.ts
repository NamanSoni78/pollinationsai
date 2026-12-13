import { getLogger } from "@logtape/logtape";
import { HTTPException } from "hono/http-exception";

const log = getLogger(["enter", "tinybird"]);
const TINYBIRD_READ_TIMEOUT_MS = 15_000;
const MAX_ERROR_BODY_BYTES = 4096;

async function readBoundedErrorText(
    response: Response,
    maxBytes: number,
): Promise<string> {
    const reader = response.body?.getReader();
    if (!reader) return "";
    const chunks: Uint8Array[] = [];
    let total = 0;
    let streamDone = false;
    try {
        while (total < maxBytes) {
            const { done, value } = await reader.read();
            if (done || !value) {
                streamDone = true;
                break;
            }
            const remaining = maxBytes - total;
            if (value.byteLength > remaining) {
                chunks.push(value.subarray(0, remaining));
                total = maxBytes;
                break;
            }
            chunks.push(value);
            total += value.byteLength;
        }
        if (!streamDone) {
            await reader.cancel();
        }
    } finally {
        reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return new TextDecoder().decode(merged);
}

/**
 * Thrown when Tinybird returns 429 (rate limit / vCPU budget exceeded). This is
 * transient, so read-only usage endpoints should degrade gracefully rather than
 * surface it as a 5xx with the raw upstream message.
 */
export class TinybirdRateLimitError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "TinybirdRateLimitError";
    }
}

export async function fetchTinybirdRows<T>(
    origin: string,
    path: string,
    token: string,
    params: Record<string, string | undefined>,
): Promise<T[]> {
    const url = new URL(path, origin);
    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== "") {
            url.searchParams.set(key, value);
        }
    }

    // Both query parameters and upstream errors can contain caller input.
    const pipe = url.pathname;
    const startedAt = Date.now();
    log.debug("TINYBIRD_REQUEST: pipe={pipe}", { pipe });

    const response = await fetch(url.toString(), {
        headers: {
            Authorization: `Bearer ${token}`,
        },
        redirect: "manual",
        signal: AbortSignal.timeout(TINYBIRD_READ_TIMEOUT_MS),
    }).catch(() => {
        throw new Error("Tinybird request failed");
    });
    const durationMs = Date.now() - startedAt;

    if (!response.ok) {
        const errorText = await readBoundedErrorText(
            response,
            MAX_ERROR_BODY_BYTES,
        );
        const message = `Tinybird error: ${response.status} ${errorText || "(empty response)"}`;
        log.error(
            "TINYBIRD_ERROR: pipe={pipe} status={status} durationMs={durationMs}",
            { pipe, status: response.status, durationMs },
        );
        if (response.status === 429) {
            throw new TinybirdRateLimitError(message);
        }
        if (response.status === 408 || response.status === 504) {
            throw new HTTPException(504, {
                message: "Analytics query timed out. Please try again.",
                cause: new Error(message),
            });
        }
        throw new Error(message);
    }

    const body = (await response.json().catch(() => {
        throw new Error("Invalid Tinybird response");
    })) as { data: T[] };
    const rows = body.data;
    // Log the row count the PIPE returned (before any caller-side filtering), so
    // "pipe returned N but caller matched 0" is diagnosable from the logs.
    log.debug(
        "TINYBIRD_RESPONSE: pipe={pipe} status={status} durationMs={durationMs} rows={rows}",
        {
            pipe,
            status: response.status,
            durationMs,
            rows: rows.length,
        },
    );
    return rows;
}

export function requireTinybirdReadToken(env: CloudflareBindings): string {
    if (!env.TINYBIRD_READ_TOKEN) {
        throw new HTTPException(500, {
            message: "Tinybird read token is not configured",
        });
    }
    return env.TINYBIRD_READ_TOKEN;
}
