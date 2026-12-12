import { readResponseText } from "../../../shared/response-bytes.ts";
import { validateUserMediaUrl } from "../../../shared/user-media-url.ts";

const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

// URLs are constructed by tools from fixed public API origins, never caller headers.
export async function fetchText(
    url,
    accept = "application/json",
    maxBytes = 512 * 1024,
) {
    const initial = validateUserMediaUrl(url);
    if (!initial.ok || initial.url.protocol !== "https:") {
        throw new Error("Upstream URL must be a valid public HTTPS endpoint.");
    }
    const initialOrigin = initial.url.origin;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let currentUrl = url;
    let response;
    try {
        for (let redirects = 0; ; redirects++) {
            response = await fetch(currentUrl, {
                headers: {
                    "User-Agent":
                        "Pollinations-Research/0.1 (hello@pollinations.ai)",
                    Accept: accept,
                },
                redirect: "manual",
                signal: controller.signal,
            });
            if (!REDIRECT_STATUSES.has(response.status)) break;
            if (redirects >= MAX_REDIRECTS) {
                throw new Error(
                    `${initial.url.hostname} exceeded maximum redirects.`,
                );
            }
            const location = response.headers.get("location");
            if (!location) {
                throw new Error(
                    `${initial.url.hostname} returned HTTP ${response.status}.`,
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
                    `${initial.url.hostname} redirected to a disallowed location.`,
                );
            }
            await response.body?.cancel().catch(() => {});
            response = undefined;
            currentUrl = checked.url.toString();
        }
        if (!response.ok)
            throw new Error(
                `${initial.url.hostname} returned HTTP ${response.status}${response.status === 429 ? "; rate limited, retry later" : ""}.`,
            );
        return await readResponseText(
            response,
            maxBytes,
            () =>
                new Error(
                    `Source response exceeds ${maxBytes / 1024} KiB; narrow the query.`,
                ),
        );
    } finally {
        controller.abort();
        clearTimeout(timer);
        await response?.body?.cancel().catch(() => {});
    }
}
export async function fetchJson(url) {
    return JSON.parse(await fetchText(url));
}
