import { POLLI_CLIENT } from "./client.js";
import { BASE_URL, ENTER_URL, resolveApiKey } from "./config.js";
import { fail, printError } from "./output.js";

export class ApiError extends Error {
    constructor(
        public readonly status: number,
        message: string,
        public readonly body = "",
    ) {
        super(message);
        this.name = "ApiError";
    }
}

/** Default deadline for API requests when the caller passes no signal,
 * so a stalled API can't hang every CLI command forever. */
const REQUEST_TIMEOUT_MS = 30_000;
/** Error bodies are recovery hints; never buffer more than this. */
const MAX_ERROR_TEXT_CHARS = 8_192;

/** Read an error body, capped: a hostile server must not stall or bloat the CLI
 * with an unbounded non-2xx body. */
export async function readErrorText(response: Response): Promise<string> {
    try {
        if (!response.body) return await response.text();
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let text = "";
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            text += decoder.decode(value, { stream: true });
            if (text.length >= MAX_ERROR_TEXT_CHARS) {
                await reader.cancel().catch(() => undefined);
                break;
            }
        }
        return text.slice(0, MAX_ERROR_TEXT_CHARS);
    } catch {
        return "Unknown error";
    }
}

/** Show the server's recovery instructions, including the link for this key. */
export function paymentHint(status: number, body: string): string | null {
    if (status !== 402) return null;
    try {
        const result = JSON.parse(body);
        const message = result?.error?.message ?? result?.message;
        if (typeof message === "string" && message.trim())
            return message.trim();
    } catch {
        if (body.trim()) return body.trim();
    }
    return `Payment required. Check your balance and key budget at ${ENTER_URL}`;
}

export const requireKey = (): string => {
    const key = resolveApiKey();
    if (!key) {
        printError("Not logged in. Run: polli auth login");
        return fail(
            "Or pipe a key: printf '%s' '<your-key>' | polli auth login --with-token",
        );
    }
    return key;
};

// The consent screen leaves these unticked, so a login approved as-is gets a
// 403 from every route that needs one. Name the box to tick instead.
const PERMISSION_HINTS: Record<string, string> = {
    keys: 'Your login didn\'t allow managing keys, agents and models. Run `polli auth login` again and tick "Manage keys, agents and models".',
    machines:
        'Your login didn\'t allow sandboxes or sites. Run `polli auth login` again and tick "Run hosted sandboxes".',
};

const permissionHint = (status: number, text: string) => {
    const permission =
        status === 403 && text.match(/'account:(keys|machines)'/)?.[1];
    if (!permission) return undefined;
    // Gen's sandbox refusal also links a page that adds it to this key.
    const grant = text.match(/https:\/\/[^\s"]+\/grant\?[^\s"]+/)?.[0];
    const hint = PERMISSION_HINTS[permission];
    return grant ? `${hint}\nOr allow it for this login: ${grant}` : hint;
};

interface RequestOptions {
    method?: string;
    body?: unknown;
    apiKey?: string;
    signal?: AbortSignal;
}

const send = async (
    baseUrl: string,
    path: string,
    options: RequestOptions = {},
): Promise<Response> => {
    const { method = "GET", body, apiKey, signal } = options;
    const key = resolveApiKey(apiKey);

    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Polli-Client": POLLI_CLIENT,
    };
    if (key) headers.Authorization = `Bearer ${key}`;

    // A caller-provided signal keeps full control of the request lifetime;
    // without one, a default deadline bounds the whole request and body read.
    const timeoutSignal = signal
        ? undefined
        : AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let res: Response;
    try {
        res = await fetch(`${baseUrl}${path}`, {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined,
            signal: signal ?? timeoutSignal,
        });
    } catch (error) {
        if (signal?.aborted) throw error;
        if (timeoutSignal?.aborted) {
            throw new ApiError(
                408,
                `Request timed out after ${REQUEST_TIMEOUT_MS}ms: ${method} ${baseUrl}${path}`,
            );
        }
        throw error;
    }

    if (!res.ok) {
        const text = await readErrorText(res);
        throw new ApiError(
            res.status,
            paymentHint(res.status, text) ??
                permissionHint(res.status, text) ??
                `${res.status} ${res.statusText}: ${text}`,
            text,
        );
    }

    return res;
};

const request = async <T>(
    baseUrl: string,
    path: string,
    options: RequestOptions = {},
): Promise<T> => {
    const res = await send(baseUrl, path, options);
    return res.json() as Promise<T>;
};

export const gen = <T>(path: string, options?: RequestOptions) =>
    request<T>(BASE_URL, path, options);

/** Same as `gen`, but returns the raw response body for non-JSON formats
 * (e.g. `format=csv` exports). */
export const genText = async (path: string, options?: RequestOptions) =>
    (await send(BASE_URL, path, options)).text();

/** Same as `gen`, but returns the response itself, e.g. to read a stream. */
export const genResponse = (path: string, options?: RequestOptions) =>
    send(BASE_URL, path, options);
