import { describe, expect, it } from "vitest";
import type { ModelName } from "../../shared/registry/registry.ts";
import {
    calculateUsageBilling,
    getRegistryModelDefinition,
} from "../../shared/registry/registry.ts";

type BillingArgs = Parameters<typeof calculateUsageBilling>[0];

function bill(
    servedBy: ModelName,
    quotedBy: ModelName,
    usage: BillingArgs["usage"],
) {
    return calculateUsageBilling({
        model: quotedBy,
        usage,
        servedBy: getRegistryModelDefinition(servedBy),
        quotedBy: getRegistryModelDefinition(quotedBy),
    });
}

// Cache-read lines the fleet's own siblings price but these sheets dropped:
// no fallback rule exists for promptCachedTokens / promptCacheWriteTokens, so
// a missing line settles $0 on both the caller price and the cost ledger.
describe("cache-read/write legs that the fleet prices but these sheets dropped", () => {
    it.each([
        // [servedBy, quotedBy, description]
        ["qwen/qwen3-vl-30b-a3b-instruct", "qwen/qwen3-vl-30b-a3b-instruct"],
        [
            "qwen/qwen3-vl-30b-a3b-instruct:openrouter:deepinfra",
            "qwen/qwen3-vl-30b-a3b-instruct",
        ],
        [
            "qwen/qwen3-vl-235b-a22b-thinking",
            "qwen/qwen3-vl-235b-a22b-thinking",
        ],
        ["mistralai/mistral-large-3:aws", "mistralai/mistral-large-3"],
        ["subquadratic/subq-snap-1.2", "subquadratic/subq-snap-1.2"],
        ["mistralai/mistral-small-3.2", "mistralai/mistral-small-3.2"],
        [
            "mistralai/mistral-small-3.2:deepinfra",
            "mistralai/mistral-small-3.2",
        ],
        ["openai/gpt-oss-20b:openrouter:parasail", "openai/gpt-oss-20b"],
        ["meta/llama-4-scout:deepinfra:priority", "meta/llama-4-scout"],
        ["meta/llama-4-scout", "meta/llama-4-scout"],
    ] as const)("%s bills cached reads above zero", (servedBy, quotedBy) => {
        const billing = bill(servedBy, quotedBy, {
            promptTextTokens: 900_000,
            promptCachedTokens: 100_000,
            completionTextTokens: 100,
        });
        expect(billing.cost.promptCachedTokens).toBeGreaterThan(0);
    });

    it("qwen3-vl-235b prices explicit cache writes (alibaba 1.25x input rule)", () => {
        const billing = bill(
            "qwen/qwen3-vl-235b-a22b-thinking",
            "qwen/qwen3-vl-235b-a22b-thinking",
            {
                promptTextTokens: 1_000_000,
                promptCacheWriteTokens: 100_000,
                completionTextTokens: 1,
            },
        );
        expect(billing.cost.promptCacheWriteTokens).toBeGreaterThan(0);
    });
});
