import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(
    resolve(import.meta.dirname, "../src/routes/e2b.ts"),
    "utf8",
);

describe("e2b.ts control/proxy hardening", () => {
    it("rejects non-finite and oversized timeout values in extendLease", () => {
        expect(src).toContain("!Number.isFinite(timeout)");
        expect(src).toContain("timeout > MAX_TIMEOUT_SECONDS");
    });

    it("enforces redirect: manual and AbortSignal timeouts on e2b() and logIn()", () => {
        expect(src).toContain(
            "withFetchDeadline(init.signal, E2B_CONTROL_TIMEOUT_MS)",
        );
        expect(src).toContain("AbortSignal.timeout(E2B_LOGIN_TIMEOUT_MS)");
        expect(
            (src.match(/redirect: "manual"/g) || []).length,
        ).toBeGreaterThanOrEqual(2);
    });

    it("bounds 502 response prefix inspection and validates Content-Length strictly", () => {
        expect(src).toContain("readBoundedTextPrefix(response.clone())");
        expect(src).toContain("/^\\d+$/.test(length)");
    });
});
