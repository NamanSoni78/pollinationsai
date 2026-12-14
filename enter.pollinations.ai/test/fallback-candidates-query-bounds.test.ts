import { parseListingPayload } from "@shared/community-endpoints.ts";
import { describe, expect, it } from "vitest";
import { fallbackTargetRejection } from "../src/routes/community-endpoints/fallbacks.ts";
// Raw import: the workers test pool cannot read files off disk.
import source from "../src/routes/community-endpoints.ts?raw";

/**
 * Extracts the `GET /:id/fallback-candidates` route handler block from
 * `enter.pollinations.ai/src/routes/community-endpoints.ts` to verify its
 * SQL projection, WHERE predicates, LIMIT, and per-action throttling.
 */
function loadFallbackCandidatesHandler(): string {
    const start = source.indexOf('"/:id/fallback-candidates"');
    expect(start, "fallback-candidates route must exist").toBeGreaterThan(-1);
    const end = source.indexOf('"/endpoint-agents"', start);
    expect(end, "next route boundary must exist").toBeGreaterThan(-1);
    return source.slice(start, end);
}

describe("GET /:id/fallback-candidates bounds and throttling", () => {
    it("bounds D1 query, omits encryptedBearerToken, and throttles per account", () => {
        const handler = loadFallbackCandidatesHandler();

        expect(
            handler,
            "handler must apply per-account action rate limit",
        ).toMatch(
            /limitAccountAction\s*\(\s*c\s*,\s*"community-fallback-candidates"\s*,\s*user\.id\s*,?\s*\)/,
        );
        expect(
            handler,
            "handler must not SELECT * (including encryptedBearerToken) from community_endpoint",
        ).not.toMatch(/endpoint:\s*schema\.communityEndpoint\s*,/);
        expect(
            handler,
            "candidate query must filter rows in SQL with WHERE",
        ).toMatch(/\.where\s*\(/);
        expect(
            handler,
            "candidate query must restrict type to proxy in SQL",
        ).toMatch(
            /eq\s*\(\s*schema\.communityEndpoint\.type\s*,\s*"proxy"\s*\)/,
        );
        expect(
            handler,
            "candidate query must apply a defensive SQL LIMIT",
        ).toMatch(/\.limit\s*\(\s*\d+\s*\)/);
    });

    it("fallbackTargetRejection works on projected rows without encryptedBearerToken", () => {
        const primary = {
            modelId: "alice/my-proxy",
            ownerUserId: "user-alice",
            modality: "text" as const,
            imagePricing: "request" as const,
            paidOnly: false,
            prices: parseListingPayload(
                "proxy",
                JSON.stringify({
                    bearerTokenCiphertext: "enc-primary",
                    api: "chat_completions",
                    modality: "text",
                    imagePricing: "request",
                    paidOnly: false,
                    perUserRpm: null,
                    fallbacks: [],
                    prices: {
                        promptTextPrice: 0.001,
                        completionTextPrice: 0.002,
                    },
                    inputModalities: ["text"],
                }),
            )!.prices,
            inputModalities: ["text" as const],
        };

        const publicCandidate = {
            ownerUserId: "user-bob",
            name: "cheap-proxy",
            type: "proxy" as const,
            visibility: "public" as const,
            pendingVisibility: null,
            pendingAt: null,
            payload: JSON.stringify({
                bearerTokenCiphertext: "enc-dummy",
                api: "chat_completions",
                modality: "text",
                imagePricing: "request",
                paidOnly: false,
                perUserRpm: null,
                fallbacks: [],
                prices: {
                    promptTextPrice: 0.0005,
                    completionTextPrice: 0.001,
                },
                inputModalities: ["text"],
            }),
            pendingPayload: null,
        };

        const privateOtherCandidate = {
            ...publicCandidate,
            name: "secret-proxy",
            visibility: "private" as const,
        };

        expect(
            fallbackTargetRejection(
                primary,
                "bob/cheap-proxy",
                publicCandidate,
            ),
            "eligible public proxy candidate must be accepted with projected columns",
        ).toBeNull();
        expect(
            fallbackTargetRejection(
                primary,
                "bob/secret-proxy",
                privateOtherCandidate,
            ),
            "other tenant private proxy must be concealed/rejected",
        ).not.toBeNull();
    });
});
