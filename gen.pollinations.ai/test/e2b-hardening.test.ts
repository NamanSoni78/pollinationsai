// Source-pinning test: keeps the e2b control/proxy hardening from silently
// regressing through upstream syncs. Pins follow the current (merged) names.
// The source is imported as a raw string because the workers test pool
// cannot read arbitrary files off disk (node:fs is virtualized).
import { describe, expect, it } from "vitest";
import src from "../src/routes/e2b.ts?raw";

describe("e2b.ts control/proxy hardening", () => {
    it("rejects non-finite and oversized timeout values in extendLease", () => {
        expect(src).toContain("!Number.isFinite(timeout)");
        expect(src).toContain("timeout > MAX_TIMEOUT_SECONDS");
    });

    it("enforces redirect: manual and deadline-bound signals on e2b() and logIn()", () => {
        expect(src).toContain(
            "withFetchDeadline(init.signal, E2B_CONTROL_TIMEOUT_MS)",
        );
        expect(src).toContain("AbortSignal.timeout(ENVD_LOGIN_TIMEOUT_MS)");
        expect(
            (src.match(/redirect: "manual"/g) || []).length,
        ).toBeGreaterThanOrEqual(2);
    });

    it("never logs 502 bodies and validates Content-Length strictly", () => {
        // Supersession note: the operational-metadata telemetry rework
        // (#22238 window) cancelled 502 bodies in upstreamError outright
        // instead of reading a bounded prefix, so the pin is now the
        // cancel-with-cleanup plus the strict length validation.
        expect(src).toContain("await response.body?.cancel().catch(() => {})");
        expect(src).toContain("/^\\d+$/.test(length)");
    });
});
