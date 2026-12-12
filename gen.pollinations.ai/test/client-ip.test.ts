import { getRealClientIp, rateLimitAddress } from "@shared/client-ip.ts";
import { getPublicOrigin } from "@shared/public-origin.ts";
import type { Context } from "hono";
import { describe, expect, it } from "vitest";

// Minimal Context stub: public-origin/client-ip only read c.req.url and headers.
function mockContext(url: string, headers: Record<string, string>): Context {
    const lower: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
    return {
        req: {
            url,
            header: (name: string) => lower[name.toLowerCase()],
        },
    } as unknown as Context;
}

describe("client IP and public origin", () => {
    // No edge hop sits in front of the Workers, so forwarding headers can
    // only come from the caller (#17462).
    it("ignores client-sent forwarding headers", () => {
        const spoofed = mockContext("https://staging.gen.pollinations.ai/x", {
            "x-forwarded-host": "gen.pollinations.ai",
            "x-original-client-ip": "9.9.9.9",
            "cf-connecting-ip": "203.0.113.42",
        });
        expect(getRealClientIp(spoofed)).toBe("203.0.113.42");
        expect(getPublicOrigin(spoofed)).toBe(
            "https://staging.gen.pollinations.ai",
        );
    });

    it("returns unknown without CF-Connecting-IP", () => {
        const local = mockContext("http://localhost:8788/x", {});
        expect(getRealClientIp(local)).toBe("unknown");
    });

    it("groups IPv6 addresses by /64 prefix for rate limiting", () => {
        expect(rateLimitAddress("2001:db8:abcd:1234::1")).toBe(
            "2001:0db8:abcd:1234",
        );
        expect(
            rateLimitAddress("2001:db8:abcd:1234:ffff:ffff:ffff:ffff"),
        ).toBe("2001:0db8:abcd:1234");
        expect(rateLimitAddress("2001:db8:abcd:1235::1")).toBe(
            "2001:0db8:abcd:1235",
        );
    });

    it("strips IPv4-mapped IPv6 prefixes instead of collapsing to 0000::", () => {
        expect(rateLimitAddress("::ffff:203.0.113.42")).toBe("203.0.113.42");
        expect(rateLimitAddress("::ffff:198.51.100.7")).toBe("198.51.100.7");
    });

    it("handles malformed IPv6 strings without throwing RangeError", () => {
        expect(rateLimitAddress("1:2:3:4:5:6:7:8::9")).toBe(
            "1:2:3:4:5:6:7:8::9",
        );
        expect(rateLimitAddress("2001::db8::1")).toBe("2001::db8::1");
    });
});
