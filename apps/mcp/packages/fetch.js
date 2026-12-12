import { readResponseText } from "../../../shared/response-bytes.ts";
import { validateUserMediaUrl } from "../../../shared/user-media-url.ts";

const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

// Only tool-owned fixed endpoints reach this helper, never caller URLs/headers.
export async function fetchText(url, body) {
    const initial = validateUserMediaUrl(url);
    if (!initial.ok || initial.url.protocol !== "https:") {
        throw new Error("Upstream URL must be a valid public HTTPS endpoint");
    }
    const initialOrigin = initial.url.origin;
    const isPost = body !== undefined;
    const init = {
        method: isPost ? "POST" : "GET",
        headers: {
            Accept: "application/json",
            "User-Agent": "Pollinations-Packages/0.1 (hello@pollinations.ai)",
            ...(isPost ? { "Content-Type": "application/json" } : {}),
        },
        body: isPost ? JSON.stringify(body) : undefined,
        redirect: "manual",
        // OSV may take 20 seconds before returning a continuation token.
        signal: AbortSignal.timeout(25000),
    };

    let currentUrl = url;
    let response;
    try {
        for (let redirects = 0; ; redirects++) {
            response = await fetch(currentUrl, init);
            if (!REDIRECT_STATUSES.has(response.status)) break;
            if (isPost) {
                throw new Error(
                    `${initial.url.hostname} attempted a redirect on a POST request`,
                );
            }
            if (redirects >= MAX_REDIRECTS) {
                throw new Error(
                    `${initial.url.hostname} exceeded maximum redirects`,
                );
            }
            const location = response.headers.get("location");
            if (!location) {
                throw new Error(
                    `${initial.url.hostname} returned HTTP ${response.status}`,
                );
            }
            const resolved = new URL(location, currentUrl).toString();
            const checked = validateUserMediaUrl(resolved);
            if (
                !checked.ok ||
                checked.url.protocol !== "https:" ||
                checked.url.origin !== initialOrigin
            ) {
                throw new Error(
                    `${initial.url.hostname} redirected to a disallowed location`,
                );
            }
            await response.body?.cancel().catch(() => {});
            response = undefined;
            currentUrl = checked.url.toString();
        }
        if (!response.ok)
            throw new Error(
                `${initial.url.hostname} returned HTTP ${response.status}`,
            );
        return await readResponseText(
            response,
            8 * 1024 * 1024,
            () =>
                new Error(
                    "Upstream response exceeds 8 MiB; request a specific version or narrower query",
                ),
        );
    } finally {
        await response?.body?.cancel().catch(() => {});
    }
}
export async function fetchJson(url, body) {
    return JSON.parse(await fetchText(url, body));
}
