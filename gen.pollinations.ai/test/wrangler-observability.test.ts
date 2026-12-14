import { describe, expect, it } from "vitest";
// Build-time inlining: workerd tests cannot read the file from disk. The
// ?raw import is the established pattern (service-providers.test.ts).
import wranglerToml from "../wrangler.toml?raw";

/**
 * Worker Logs are enabled by default (wrangler >= 3.78, including v4) and
 * their invocation logs record request.url and the URL path. Gen's
 * /text/:prompt{...}, /image/:prompt{...} and /audio/:text routes carry the
 * full prompt in the path, so an invocation log records the caller's prompt
 * verbatim — and one log event per request also bills under a bad-key flood.
 * redact_query_string cannot help because the prompt is the path. Enter and
 * media pin the same stanza; this pins gen's production deploy to it.
 */
describe("gen wrangler production observability", () => {
    it("disables invocation logs like enter and media", () => {
        expect(wranglerToml).toContain("[env.production.observability]");
        expect(wranglerToml).toContain("[env.production.observability.logs]");
        const sectionBody = (header: string): string => {
            const start = wranglerToml.indexOf(header);
            expect(start).toBeGreaterThanOrEqual(0);
            const body = wranglerToml.slice(start + header.length);
            const next = body.indexOf("\n[");
            return next === -1 ? body : body.slice(0, next);
        };
        expect(sectionBody("[env.production.observability]")).toContain(
            "redact_query_string = true",
        );
        expect(sectionBody("[env.production.observability.logs]")).toContain(
            "invocation_logs = false",
        );
    });

    it("keeps the prompt-carrying routes on the gen worker", () => {
        // The routes that make prompt redaction impossible, so the config
        // stays required for as long as they exist.
        const routeFiles = wranglerToml;
        expect(routeFiles).toContain('pattern = "gen.pollinations.ai"');
    });
});
