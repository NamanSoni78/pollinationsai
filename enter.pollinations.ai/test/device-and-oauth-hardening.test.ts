import { describe, expect, it } from "vitest";

// Raw imports: the workers test pool cannot read files off disk.
import dev from "../src/routes/device.ts?raw";
import oauth from "../src/routes/oauth.ts?raw";

describe("device.ts atomic state transitions & RFC 8628 client_id binding + oauth.ts constant-time PKCE", () => {

    it("gates /approve and /deny updates on status='pending' with returning()", () => {
        const pendingGuards =
            dev.match(/eq\(schema\.deviceCode\.status,\s*"pending"\)/g) ?? [];
        expect(pendingGuards.length).toBeGreaterThanOrEqual(2);
        expect(dev).toContain("Device code is no longer pending");
    });

    it("rejects a provided client_id that does not match the bound app and atomically consumes approved rows", () => {
        // Upstream's guarded form (a poll may omit client_id; a wrong one is
        // refused) supersedes the earlier always-required form, which broke
        // RFC 8628 public-client polls that legitimately omit client_id.
        expect(dev).toContain("body.client_id !== device.clientId");
        expect(dev).toContain('eq(schema.deviceCode.status, "approved")');
        expect(dev).toContain("if (consumed.length !== 1)");
    });

    it("compares PKCE challenge in constant time", () => {
        expect(oauth).toContain("diff |= a[i] ^ b[i]");
        expect(oauth).toContain("return diff === 0;");
    });
});
