// Source-pinning test: keeps the MCP/proxy body-limit and FFmpeg SSRF/
// deadline hardening from silently regressing through upstream syncs. The
// sources are imported as raw strings because the workers test pool cannot
// read arbitrary files off disk (node:fs is virtualized).
import { describe, expect, it } from "vitest";
import mcp from "../src/routes/mcp.ts?raw";
import proxy from "../src/routes/proxy.ts?raw";
import wr from "../../apps/mcp/ffmpeg/wrangler.jsonc?raw";
import ff from "../../apps/mcp/ffmpeg/worker.js?raw";

describe("MCP & proxy unconditional body limits + FFmpeg SSRF/timeout hardening", () => {
    it("applies limitMcpBody unconditionally to all POST /mcp/:serverId requests", () => {
        expect(mcp).not.toContain("bodyLimitedMcpServers");
        expect(mcp).toContain("return limitMcpBody(c, next);");
    });

    it("caps POST /3d/:prompt and POST /v1/images/generations bodies before JSON parsing", () => {
        expect(proxy).toContain(
            'textBodyLimit,\n        validator("json", Generate3dRequestBodySchema)',
        );
        // Upstream PR #22064 added an explicit 51 MB cap ahead of the images
        // validator; the fork's textBodyLimit is kept before it, so the
        // anonymous-caller cap still precedes body buffering.
        expect(proxy).toContain("maxSize: 51 * 1024 * 1024");
        expect(proxy).toContain(
            'textBodyLimit,\n        // The JSON validator buffers',
        );
        expect(proxy).toContain(
            'validator("json", CreateImageRequestSchema)',
        );
    });

    it("enables global_fetch_strictly_public and bounds FFmpeg source transfers by the run deadline", () => {
        expect(wr).toContain('"global_fetch_strictly_public"');
        // The run-wide deadline (#22233) supersedes the old per-fetch
        // 15 s redirect-probe timeout: source downloads, redirects, and
        // container processing now share one FFMPEG_MAX_RUN_MS budget, with
        // MAX_SOURCE_REDIRECTS still bounding the redirect loop.
        expect(ff).toContain("FFMPEG_MAX_RUN_MS");
        expect(ff).toContain("MAX_SOURCE_REDIRECTS");
        expect(ff).toContain('redirect: "manual"');
    });
});
