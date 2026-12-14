import type { Context } from "hono";

const REDACTED = "[redacted]";
export const MAX_REQUEST_INPUT_BYTES = 32 * 1024;

const SENSITIVE_KEY =
    /(^|[-_])(authorization|cookie|api[-_]?key|token|secret|password|passwd|credential)s?([-_]|$)/i;

function redactValue(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(redactValue);
    }
    if (value && typeof value === "object") {
        const result: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) {
            result[k] = SENSITIVE_KEY.test(k) ? REDACTED : redactValue(v);
        }
        return result;
    }
    return value;
}

function collectRedactedHeaders(headers: Headers): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [name, value] of headers.entries()) {
        out[name] = SENSITIVE_KEY.test(name) ? REDACTED : value;
    }
    return out;
}

async function readBoundedBody(
    request: Request,
    maxBytes: number,
): Promise<
    | { truncated: true; bytes: number; limit: number }
    | { truncated: false; text: string }
> {
    const contentLengthHeader = request.headers.get("content-length");
    const declaredLength = contentLengthHeader
        ? Number(contentLengthHeader)
        : 0;
    const body = request.body;
    if (!body) {
        return { truncated: false, text: "" };
    }
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel().catch(() => {});
                return {
                    truncated: true,
                    bytes: Math.max(
                        total,
                        Number.isFinite(declaredLength) ? declaredLength : 0,
                    ),
                    limit: maxBytes,
                };
            }
            chunks.push(value);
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
    return {
        truncated: false,
        text: new TextDecoder().decode(merged),
    };
}

export async function collectRequestInputs(
    c: Context,
): Promise<Record<string, unknown>> {
    const headers = collectRedactedHeaders(c.req.raw.headers);
    const query = redactValue(c.req.query());
    const result: Record<string, unknown> = {
        headers,
        query,
    };

    const method = c.req.method.toUpperCase();
    if (method === "GET" || method === "HEAD") {
        return result;
    }

    const bodyRead = await readBoundedBody(c.req.raw, MAX_REQUEST_INPUT_BYTES);
    if (bodyRead.truncated) {
        result.body = {
            error: "request_body_truncated",
            bytes: bodyRead.bytes,
            limit: bodyRead.limit,
        };
        return result;
    }

    if (!bodyRead.text) {
        return result;
    }

    const contentType = c.req.header("content-type") ?? "";
    if (contentType.includes("application/json")) {
        try {
            result.body = redactValue(JSON.parse(bodyRead.text));
            return result;
        } catch {
            // Fall through to raw text if JSON is malformed.
        }
    }

    result.body = bodyRead.text;
    return result;
}
