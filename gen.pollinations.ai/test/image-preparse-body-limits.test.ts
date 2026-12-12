import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Mirrors speech-preparse-body-limits.test.ts (issue 304 / upstream PR #22064):
// the two image POST chains and the 3D JSON chain buffer the whole request body
// (validator("json") / resolveModel's multipart+JSON parse, model.ts:274-300)
// before generationAccess can reject an anonymous request, so a pre-parse
// bodyLimit must precede the first body-touching middleware in each chain.

const source = readFileSync(
    new URL("../src/routes/proxy.ts", import.meta.url),
    "utf8",
);

function chainWindow(route: string, from: "first" | "last"): string {
    const at =
        from === "first"
            ? source.indexOf(`"${route}`)
            : source.lastIndexOf(`"${route}`);
    expect(at).toBeGreaterThan(-1);
    return source.slice(at, at + 3200);
}

describe("pre-parse bodyLimit precedes body buffering on the image/3D routes", () => {
    it("guards /v1/images/generations (JSON buffered by validator before auth)", () => {
        const window = chainWindow("/v1/images/generations", "first");
        const limitAt = window.indexOf("bodyLimit({");
        const bufferAt = window.indexOf('validator("json"');
        expect(limitAt).toBeGreaterThan(-1);
        expect(bufferAt).toBeGreaterThan(-1);
        expect(limitAt).toBeLessThan(bufferAt);
    });

    it("guards /v1/images/edits (multipart/JSON buffered by resolveModel before auth)", () => {
        const window = chainWindow("/v1/images/edits", "first");
        const limitAt = window.indexOf("bodyLimit({");
        const bufferAt = window.indexOf("resolveModel(");
        expect(limitAt).toBeGreaterThan(-1);
        expect(bufferAt).toBeGreaterThan(-1);
        expect(limitAt).toBeLessThan(bufferAt);
    });

    it("guards POST /3d/:prompt (JSON buffered by validator before auth)", () => {
        // The GET /3d/:prompt route appears first; the POST is the last.
        const window = chainWindow("/3d/:prompt", "last");
        const limitAt = window.indexOf("bodyLimit({");
        const bufferAt = window.indexOf('validator("json"');
        expect(limitAt).toBeGreaterThan(-1);
        expect(bufferAt).toBeGreaterThan(-1);
        expect(limitAt).toBeLessThan(bufferAt);
    });

    it("caps at the family ceiling (51 MiB gate, 50 MB docs message)", () => {
        expect(source).toContain("maxSize: 51 * 1024 * 1024");
        expect(source).toContain("Image request must be 50 MB or smaller.");
    });
});
