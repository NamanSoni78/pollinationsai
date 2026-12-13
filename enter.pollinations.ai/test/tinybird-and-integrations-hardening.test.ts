import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("referral, quest-leaderboard, and integrations hardening", () => {
    it("sets redirect: manual, timeout, and body cancel on referral Tinybird ingest", () => {
        const ref = readFileSync(
            new URL("../src/routes/referral.ts", import.meta.url),
            "utf8",
        );
        expect(ref).toContain('redirect: "manual"');
        expect(ref).toContain("AbortSignal.timeout(10_000)");
        expect(ref).toContain("response.body?.cancel()");
    });

    it("sets redirect: manual and 64 KiB bounded read on quest-leaderboard Tinybird ingest", () => {
        const ql = readFileSync(
            new URL("../src/routes/quest-leaderboard.ts", import.meta.url),
            "utf8",
        );
        expect(ql).toContain('redirect: "manual"');
        expect(ql).toContain("MAX_TINYBIRD_JSON_BYTES = 64 * 1024");
        expect(ql).toContain("response.body?.cancel()");
    });

    it("validates :id against strict allowlist and enforces timeout in integrations.ts", () => {
        const integ = readFileSync(
            new URL("../src/routes/integrations.ts", import.meta.url),
            "utf8",
        );
        expect(integ).toContain("/^[a-zA-Z0-9_-]{1,128}$/");
        expect(integ).toContain("AbortSignal.timeout(15_000)");
    });
});
