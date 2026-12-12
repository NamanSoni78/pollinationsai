import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentsCommand } from "../src/commands/agents.js";
import { myModelsCommand } from "../src/commands/my-models.js";
import { sitesCommand } from "../src/commands/sites.js";
import { setKeyOverride } from "../src/lib/config.js";
import { ExitSignal, setOutputMode } from "../src/lib/output.js";

/** One prepared CLI run: key + json mode + silent stdio + a global fetch
 * stub that records what the real fetch would send on the wire, including
 * the pathname undici's URL parser normalizes dot-segments into. */
const prepare = () => {
    setKeyOverride("sk_test");
    setOutputMode("json");
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const requests = [];
    const fetch = vi.fn(async (url, init) => {
        const wire = new URL(String(url));
        requests.push({
            url: String(url),
            pathname: wire.pathname,
            method: init?.method ?? "GET",
            auth: init?.headers?.Authorization ?? null,
        });
        if (String(url).includes("/upload")) {
            // A minimal Cloudflare upload session: no buckets left to upload.
            return Response.json({
                uploadUrl: "https://upload.example/put",
                jwt: "jwt",
                buckets: [],
            });
        }
        return Response.json({ name: "demo", url: "https://demo.example" });
    });
    vi.stubGlobal("fetch", fetch);
    return { fetch, requests };
};

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setKeyOverride(undefined);
    setOutputMode("human");
});

const stderr = () =>
    vi
        .mocked(process.stderr.write)
        .mock.calls.map((chunk) => String(chunk))
        .join("");

describe("account URL id validation — sites", () => {
    it.each(["..", "."])(
        "deploy refuses a dot-segment site name %j before any request",
        async (name) => {
            const { fetch } = prepare();
            const dir = mkdtempSync(join(tmpdir(), "polli-site-"));
            try {
                await expect(
                    sitesCommand.parseAsync(["deploy", dir, "--name", name], {
                        from: "user",
                    }),
                ).rejects.toThrow(ExitSignal);
                expect(fetch).not.toHaveBeenCalled();
                expect(stderr()).toContain("ite name must be");
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        },
    );

    it.each(["..", ".", "a/../b", "Demo", "my--site", "", "n"])(
        "delete refuses an invalid site name %j before any request",
        async (name) => {
            const { fetch } = prepare();
            await expect(
                sitesCommand.parseAsync(["delete", name], { from: "user" }),
            ).rejects.toThrow(ExitSignal);
            expect(fetch).not.toHaveBeenCalled();
            expect(stderr()).toContain("ite name must be");
        },
    );

    it("keeps a valid site name on the same URLs as before", async () => {
        const { fetch, requests } = prepare();
        const dir = mkdtempSync(join(tmpdir(), "polli-site-"));
        try {
            await sitesCommand.parseAsync(
                ["deploy", dir, "--name", "my-site"],
                { from: "user" },
            );
            expect(requests.map((r) => [r.method, r.pathname, r.auth])).toEqual(
                [
                    ["POST", "/account/sites/my-site/upload", "Bearer sk_test"],
                    ["PUT", "/account/sites/my-site", "Bearer sk_test"],
                ],
            );

            await sitesCommand.parseAsync(["delete", "my-site"], {
                from: "user",
            });
            expect(requests[2]).toMatchObject({
                method: "DELETE",
                pathname: "/account/sites/my-site",
                auth: "Bearer sk_test",
            });
            expect(fetch).toHaveBeenCalledTimes(3);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe("account URL id validation — agents", () => {
    const UUID = "3f2504e0-4f89-41d3-9a0c-93053482e104";

    it.each([
        ["get", ".."],
        ["get", "."],
        ["delete", ".."],
        ["sync", ".."],
        ["update", "a/../b"],
        ["get", "x?y=1"],
        ["delete", "z#f"],
        ["get", "a b"],
        ["update", ""],
        ["get", "a".repeat(65)],
    ])(
        "refuses invalid agent id on %s %j before any request",
        async (sub, id) => {
            const { fetch } = prepare();
            await expect(
                agentsCommand.parseAsync([sub, id], { from: "user" }),
            ).rejects.toThrow(ExitSignal);
            expect(fetch).not.toHaveBeenCalled();
            expect(stderr()).toContain("Agent id must be");
        },
    );

    it("keeps a valid agent id on the same URLs as before", async () => {
        const { fetch, requests } = prepare();
        await agentsCommand.parseAsync(["get", UUID], { from: "user" });
        await agentsCommand.parseAsync(["delete", UUID], { from: "user" });
        await agentsCommand.parseAsync(["sync", UUID], { from: "user" });
        expect(requests.map((r) => [r.method, r.pathname])).toEqual([
            ["GET", `/account/agents/${UUID}`],
            ["DELETE", `/account/agents/${UUID}`],
            ["POST", `/account/agents/${UUID}/sync`],
        ]);
        expect(fetch).toHaveBeenCalledTimes(3);
    });
});

describe("account URL id validation — my-models", () => {
    const UUID = "6f2504e0-4f89-41d3-9a0c-93053482e104";

    it.each([
        ["delete", ".."],
        ["update", "."],
        ["health", ".."],
        ["delete", "a/../b"],
        ["update", "x?y=1"],
        ["health", ""],
        ["delete", "a".repeat(65)],
    ])(
        "refuses invalid model id on %s %j before any request",
        async (sub, id) => {
            const { fetch } = prepare();
            await expect(
                myModelsCommand.parseAsync([sub, id], { from: "user" }),
            ).rejects.toThrow(ExitSignal);
            expect(fetch).not.toHaveBeenCalled();
            expect(stderr()).toContain("Model id must be");
        },
    );

    it("keeps a valid model id on the same URLs as before", async () => {
        const { requests } = prepare();
        await myModelsCommand.parseAsync(["delete", UUID], { from: "user" });
        expect(requests.map((r) => [r.method, r.pathname, r.auth])).toEqual([
            ["DELETE", `/account/my-models/${UUID}`, "Bearer sk_test"],
        ]);
    });
});
