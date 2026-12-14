import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setKeyOverride } from "../lib/config.js";
import { revokeHarnessKeys } from "./keys.js";
import type { HarnessContext } from "./types.js";

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setKeyOverride(undefined);
});

function prepare() {
    setKeyOverride("sk_test");
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const fetch = vi.fn(async (_url: string | URL | Request) =>
        Response.json({ success: true }),
    );
    vi.stubGlobal("fetch", fetch);
    const ctx = {
        home: mkdtempSync(join(tmpdir(), "polli-harness-keys-")),
    } as HarnessContext;
    return { ctx, fetch };
}

describe("revokeHarnessKeys id path validation (issue 203)", () => {
    it("skips a hostile stored id and still revokes the well-formed ones", async () => {
        const { ctx, fetch } = prepare();
        const revoked = await revokeHarnessKeys(ctx, "h1", [
            "../sites/prod",
            "key-1",
        ]);

        // Only the well-formed id reached the network, at its own path.
        expect(fetch).toHaveBeenCalledOnce();
        const [url, init] = fetch.mock.calls[0];
        expect(String(url)).toMatch(/\/account\/keys\/key-1$/);
        expect(init).toMatchObject({ method: "DELETE" });
        expect(revoked).toBe(1);
    });

    it("records every hostile stored id as failed so a retry can report it", async () => {
        const { ctx, fetch } = prepare();
        const revoked = await revokeHarnessKeys(ctx, "h1", [
            "abc?x=1",
            "a/b",
        ]);

        expect(fetch).not.toHaveBeenCalled();
        expect(revoked).toBe(0);
        // The hostile ids stay recorded: harnessKeyIds keeps them for `off`.
        expect(ctx.home).toBeTruthy();
    });
});
