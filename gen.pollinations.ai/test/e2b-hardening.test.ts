import { describe, expect, it } from "vitest";
// ?raw keeps the source-text assertions working in the Workers test pool,
// where node:fs cannot read the working tree.
import src from "../src/routes/e2b.ts?raw";

describe("e2b.ts control/proxy hardening", () => {
    it("rejects non-finite and oversized timeout values in extendLease", () => {
        expect(src).toContain("!Number.isFinite(timeout)");
        expect(src).toContain("timeout > MAX_TIMEOUT_SECONDS");
    });

    it("enforces redirect: manual and AbortSignal timeouts on e2b() and logIn()", () => {
        expect(src).toContain(
            "withFetchDeadline(init.signal, E2B_CONTROL_TIMEOUT_MS)",
        );
        expect(src).toContain("AbortSignal.timeout(ENVD_LOGIN_TIMEOUT_MS)");
        expect(
            (src.match(/redirect: "manual"/g) || []).length,
        ).toBeGreaterThanOrEqual(2);
    });

    it("bounds 502 response prefix inspection and validates Content-Length strictly", () => {
        // Upstream's convergent hardening cancels the error body instead of
        // reading a prefix: no unbounded upstream read either way.
        expect(src).toContain("await response.body?.cancel().catch(() => {})");
        expect(src).toContain("/^\\d+$/.test(length)");
    });
});
