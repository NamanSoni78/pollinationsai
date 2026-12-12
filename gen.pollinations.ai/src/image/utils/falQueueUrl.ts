import { UpstreamError } from "@shared/error.ts";

/**
 * Provider-returned fal queue URLs (`status_url` / `response_url`) are
 * attacker-controllable if the upstream response is compromised or follows
 * a redirect. Validate them before attaching `FAL_KEY` credentials.
 *
 * Requires https, no embedded credentials, and a `queue.fal.run` /
 * `*.fal.run` host — matching the pinning contract the other fal queue
 * clients already enforce (issues 232 / 267).
 */
export function assertFalQueueUrl(rawUrl: string, label: string): URL {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw invalidQueueUrl(label, rawUrl);
    }
    if (url.protocol !== "https:") throw invalidQueueUrl(label, rawUrl);
    if (url.username || url.password) throw invalidQueueUrl(label, rawUrl);
    const host = url.hostname.toLowerCase();
    if (host !== "queue.fal.run" && !host.endsWith(".fal.run")) {
        throw invalidQueueUrl(label, rawUrl);
    }
    return url;
}

function invalidQueueUrl(label: string, rawUrl: string): UpstreamError {
    return UpstreamError.fromProvider(502, {
        message: `${label}: queue URL outside *.fal.run`,
        requestUrl: URL.parse(rawUrl) ?? undefined,
    });
}
