import {
    getCostDefinition,
} from "@shared/registry/registry.ts";
import { TEXT_FALLBACKS } from "@shared/registry/text-fallbacks.ts";
import { describe, expect, it } from "vitest";

/**
 * OpenRouter publishes endpoint-level pricing at
 * openrouter.ai/api/v1/models/<model>/endpoints (fetched 2026-11-19):
 *  - minimax/minimax-m2.7: the pinned novita/fp8 endpoint was delisted; this
 *    PR originally repinned the route to gmicloud/fp8 ($0.21/$0.042/$0.84
 *    per 1M). Upstream #20960 (2026-12-01) later repinned the same dead
 *    route to groq with approved Groq pricing ($0.6/$1.8 per 1M, no separate
 *    cached rate), so the merged registry keeps the newer upstream pin and
 *    this regression test asserts the sheet still matches the endpoint the
 *    route is pinned to.
 *  - qwen/qwen3-coder-next: the streamlake endpoint is delisted; the fork
 *    originally repinned the fallback route to parasail/bf16, and upstream
 *    later resolved the dead pin by deleting the whole streamlake fallback
 *    entry (2026-12 window) — the merged registry keeps upstream's removal,
 *    so the route no longer exists and this regression test asserts absence.
 * Settlement bills the registry sheet against the endpoint that actually
 * serves the pinned route, so the sheets must describe live endpoints.
 */
const CREDIT_FEE = 1.055;
const perToken = (rate: number) => (rate * CREDIT_FEE) / 1_000_000;

describe("OpenRouter endpoint pin refresh (2026-11-19)", () => {
    it("minimax-m2.7 bills groq, the live endpoint it is pinned to (upstream #20960 repin)", () => {
        const cost = getCostDefinition("minimax/minimax-m2.7");
        expect(cost?.promptTextTokens).toBeCloseTo(perToken(0.6), 15);
        expect(cost?.completionTextTokens).toBeCloseTo(perToken(1.8), 15);
    });
    it("the qwen3-coder streamlake fallback is gone (upstream deleted the dead pin)", () => {
        // Cast: the key is intentionally absent from the typed registry —
        // the regression is its removal, not its shape.
        const fallbacks = TEXT_FALLBACKS as Record<
            string,
            Record<string, unknown> | undefined
        >;
        const fallback = fallbacks["qwen/qwen3-coder-next"]?.[
            "qwen/qwen3-coder-next:openrouter:streamlake"
        ];
        expect(fallback).toBeUndefined();
    });
});
