import { describe, expect, it } from "vitest";

// Mirrors speech-preparse-body-limits.test.ts (issue 304 / upstream PR #22064):
// the two image POST chains and the 3D JSON chain buffer the whole request body
// (validator("json") / resolveModel's multipart+JSON parse, model.ts:274-300)
// before generationAccess can reject an anonymous request, so a pre-parse
// bodyLimit must precede the first body-touching middleware in each chain.
//
// After upstream #22590 factored the shared limits into
// routes/generation-handlers.ts, the caps stay path-scoped: a .use() line
// registered ahead of the typed route chain applies the limit before any
// route middleware can buffer the body.

// Raw import: the workers test pool cannot read files off disk.
import source from "../src/routes/proxy.ts?raw";

function assertScopedBeforeRoute(useLine: string, postAnchor: string) {
    const limitAt = source.indexOf(useLine);
    expect(limitAt).toBeGreaterThan(-1);
    const postAt = source.indexOf(postAnchor);
    expect(postAt).toBeGreaterThan(-1);
    // Hono runs .use() middleware in registration order ahead of the route
    // chain that follows it.
    expect(limitAt).toBeLessThan(postAt);
}

describe("pre-parse bodyLimit precedes body buffering on the image/3D routes", () => {
    it("guards /v1/images/generations (JSON buffered by validator before auth)", () => {
        assertScopedBeforeRoute(
            '.use("/v1/images/generations", imageBodyLimit)',
            '.post(\n        "/v1/images/generations"',
        );
    });

    it("guards /v1/images/edits (multipart/JSON buffered by resolveModel before auth)", () => {
        assertScopedBeforeRoute(
            '.use("/v1/images/edits", imageBodyLimit)',
            '.post(\n        "/v1/images/edits"',
        );
    });

    it("guards POST /3d/:prompt (JSON buffered by validator before auth)", () => {
        // The path-scoped .use() cap is method-agnostic: it also covers the
        // POST chain, whose route string appears after the GET chain.
        assertScopedBeforeRoute(
            '.use("/3d/:prompt{[\\\\s\\\\S]+}", imageBodyLimit)',
            '.get(\n        "/3d/:prompt{[\\\\s\\\\S]+}"',
        );
    });

    it("caps at the family ceiling (51 MiB gate, 50 MB docs message)", () => {
        expect(source).toContain("maxSize: 51 * 1024 * 1024");
        expect(source).toContain("Image request must be 50 MB or smaller.");
    });
});
