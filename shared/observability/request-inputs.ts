import type { Context } from "hono";

export type RequestInputs = {
    params?: Record<string, string>;
    query?: Record<string, string | string[]>;
    body?: unknown;
};

const BODY_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CREDENTIAL_QUERY_PARAMS = new Set([
    "access_token",
    "accesstoken",
    "api_key",
    "apikey",
    "authorization",
    "bearer_token",
    "bearertoken",
    "headers",
    "key",
    "token",
]);
const REDACTED = "[redacted]";

// Error envelopes are built after a route has already failed, so nothing
// needs the request body anymore: observability must never become the thing
// that buffers an oversized body into the shared isolate. 64 KiB is enough
// to identify the offending request; the truncate marker reports the true
// size, and the unread tail of the stream is cancelled instead of read.
const MAX_REQUEST_BODY_BYTES = 64 * 1024;

export function redactCredentialQueryParams(url: URL): string {
    const redacted = new URL(url);
    for (const param of redacted.searchParams.keys()) {
        if (CREDENTIAL_QUERY_PARAMS.has(param.toLowerCase())) {
            redacted.searchParams.set(param, REDACTED);
        }
    }
    return redacted.toString();
}

export async function collectRequestInputs(c: Context): Promise<RequestInputs> {
    const inputs: RequestInputs = {
        params: removeEmptyRecord(safeParams(c)),
        query: removeEmptyRecord(queryParams(c)),
    };

    const body = await requestBody(c);
    if (body !== undefined) {
        inputs.body = body;
    }

    return removeUndefined(inputs);
}

// Hono's c.req.param() throws TypeError when called on a request that didn't
// match any route (e.g. when an error fires before routing completes, or in
// the notFound/onError handlers). Since this helper exists to enrich error
// envelopes, it must never crash the error handler.
function safeParams(c: Context): Record<string, string> {
    try {
        return c.req.param();
    } catch {
        return {};
    }
}

export function stringifyRequestInputs(inputs: RequestInputs | undefined) {
    try {
        return JSON.stringify(inputs ?? {});
    } catch (error) {
        return JSON.stringify({
            error: "request_inputs_json_stringify_failed",
            message: error instanceof Error ? error.message : String(error),
        });
    }
}

async function requestBody(c: Context): Promise<unknown> {
    if (!BODY_METHODS.has(c.req.method)) return undefined;

    const contentType = c.req.header("content-type") || "";
    if (!contentType) return undefined;

    try {
        if (c.req.raw.bodyUsed) {
            // The route already read the body through Hono, which caches the
            // parsed value: re-use that cache instead of the (now consumed)
            // stream — no new buffering happens either way.
            if (contentType.includes("json")) {
                return redactBodyFields(await c.req.json());
            }

            if (
                contentType.includes("multipart/form-data") ||
                contentType.includes("application/x-www-form-urlencoded")
            ) {
                return redactBodyFields(
                    formDataToObject(await c.req.formData()),
                );
            }

            const text = await c.req.text();
            return text || undefined;
        }

        const body = await readBodyBytes(c);
        if (!body) return undefined;

        if (body.truncated) {
            return {
                error: "request_body_truncated",
                bytes: body.totalBytes,
                limit: MAX_REQUEST_BODY_BYTES,
            };
        }

        if (body.totalBytes === 0) return undefined;

        if (contentType.includes("json")) {
            try {
                return redactBodyFields(JSON.parse(body.text));
            } catch (error) {
                return {
                    error: "request_body_unavailable",
                    message: error instanceof Error
                        ? error.message
                        : String(error),
                };
            }
        }

        if (
            contentType.includes("multipart/form-data") ||
            contentType.includes("application/x-www-form-urlencoded")
        ) {
            // The bounded read buffers bytes, not UTF-8 text, so binary
            // multipart parts keep surviving it intact.
            const formData = await new Response(body.bytes, {
                headers: { "content-type": contentType },
            }).formData();
            return redactBodyFields(formDataToObject(formData));
        }

        return body.text || undefined;
    } catch (error) {
        return {
            error: "request_body_unavailable",
            message: error instanceof Error ? error.message : String(error),
        };
    }
}

async function readBodyBytes(
    c: Context,
): Promise<{
    bytes: Uint8Array<ArrayBuffer>;
    text: string;
    totalBytes: number;
    truncated: boolean;
} | null> {
    const body = c.req.raw.body;
    if (!body) return null;

    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let truncated = false;

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_REQUEST_BODY_BYTES) {
            truncated = true;
            await reader.cancel().catch(() => {});
            break;
        }
        chunks.push(value);
    }

    if (truncated) {
        return { bytes: new Uint8Array(0), text: "", totalBytes, truncated };
    }

    const buffer = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
        buffer.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return {
        bytes: buffer,
        text: new TextDecoder().decode(buffer),
        totalBytes,
        truncated: false,
    };
}

function queryParams(c: Context): Record<string, string | string[]> {
    return Object.fromEntries(
        Object.entries(c.req.queries()).map(([key, values]) => [
            key,
            redactQueryParam(key, values.length === 1 ? values[0] : values),
        ]),
    );
}

function redactQueryParam(
    key: string,
    value: string | string[],
): string | string[] {
    return CREDENTIAL_QUERY_PARAMS.has(key.toLowerCase()) ? REDACTED : value;
}

function redactBodyFields(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(redactBodyFields);
    }

    if (!value || typeof value !== "object") {
        return value;
    }

    return Object.fromEntries(
        Object.entries(value).map(([key, fieldValue]) => [
            key,
            CREDENTIAL_QUERY_PARAMS.has(key.toLowerCase())
                ? REDACTED
                : redactBodyFields(fieldValue),
        ]),
    );
}

function formDataToObject(formData: FormData): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const [key, value] of formData.entries()) {
        const serialized =
            value instanceof File
                ? {
                      name: value.name,
                      size: value.size,
                      type: value.type,
                  }
                : value;

        const existing = result[key];
        if (existing === undefined) {
            result[key] = serialized;
        } else if (Array.isArray(existing)) {
            existing.push(serialized);
        } else {
            result[key] = [existing, serialized];
        }
    }

    return result;
}

function removeEmptyRecord<T extends Record<string, unknown>>(
    record: T,
): T | undefined {
    return Object.keys(record).length ? record : undefined;
}

function removeUndefined<T extends Record<string, unknown>>(record: T): T {
    return Object.fromEntries(
        Object.entries(record).filter(([, value]) => value !== undefined),
    ) as T;
}
