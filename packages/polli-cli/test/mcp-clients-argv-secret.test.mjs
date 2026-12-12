#!/usr/bin/env node
/**
 * Offline verification harness: the user's Pollen API key must never reach a
 * child process's argv (`ps auxww`, /proc/<pid>/cmdline expose it to every
 * local user — CWE-214) when `polli mcp install` wires up claude-code /
 * gemini / amp / codex.
 *
 * The module under test, src/mcp/clients.ts, is bundled with esbuild in
 * memory. Packages that only exist in node_modules (absent in this offline
 * environment) and the heavy harness modules are replaced with stubs:
 *
 *   - "cross-spawn"  -> recorder: every spawn.sync(command, args, opts) call
 *                       is captured on globalThis.__polliSpawnCalls and
 *                       reported as a successful child (status 0).
 *   - "yaml"/"json5" -> minimal parsers (json5 accepts the strict-JSON
 *                       fixtures this harness writes; yaml is never reached
 *                       because the hermes adapter is out of scope).
 *   - harnesses/{hermes,opencode,pi}.ts -> their path helpers only.
 *
 * RED  (unpatched clients.ts): the claude/gemini/amp adapters call
 *      spawn.sync("claude"|"gemini"|"amp", [..., "--header",
 *      `Authorization[:=] Bearer <key>`]) — the key check below FAILS and
 *      the offending argv is printed.
 * GREEN (patched): the key never appears in any spawn record; it is written
 *      straight into each client's JSON config (0600, atomic), the entry
 *      carries the same server id/url, foreign entries survive, and codex
 *      keeps its argv-free `--bearer-token-env-var` + ~/.codex/.env flow.
 *      Config-dir overrides (CLAUDE_CONFIG_DIR, XDG_CONFIG_HOME) are covered
 *      too, mirroring the vitest suite's coverage style.
 *
 * Run: node packages/polli-cli/test/mcp-clients-argv-secret.test.mjs
 * (esbuild is resolved via require("esbuild") — set NODE_PATH to a global
 * npm root when no local node_modules exists, e.g.
 * NODE_PATH=/home/z/.npm-global/lib/node_modules node …test.mjs)
 * POLLI_CLI_ROOT=<dir> bundles clients.ts from another checkout (e.g. the
 * pristine upstream commit) to reproduce the RED state.
 * Exit code 0 = all checks green, 1 = at least one failing check.
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let esbuild;
try {
    esbuild = require("esbuild");
} catch {
    esbuild = require("/home/z/.npm-global/lib/node_modules/esbuild");
}

const PKG = process.env.POLLI_CLI_ROOT ?? join(import.meta.dirname, "..");
const CANARY = "sk_test_argv_canary_9f2e7d4c21";

// --------------------------------------------------------------------------
// esbuild bundle of src/mcp/clients.ts with offline stubs
// --------------------------------------------------------------------------

const spawnStub = `
const record = (command, args, opts) => {
    (globalThis.__polliSpawnCalls ??= []).push({ command, args, opts });
    return { status: 0, stdout: "", stderr: "" };
};
export default { sync: record };
export const sync = record;
export const spawn = record;
`;

const yamlStub = `
export const isMap = () => false;
export const parseDocument = () => {
    throw new Error("yaml stub: the hermes adapter is out of scope here");
};
`;

const json5Stub = `
export default { parse: (text) => JSON.parse(text) };
`;

const harnessStubs = {
    "hermes.ts": `
import { join } from "node:path";
export const hermesHome = (ctx) => join(ctx.home, ".hermes");
`,
    "opencode.ts": `
import { join } from "node:path";
export const opencodeConfigFile = (ctx) =>
    join(ctx.home, ".config", "opencode", "opencode.json");
`,
    "pi.ts": `
import { join } from "node:path";
export const piAgentDir = (ctx) => join(ctx.home, ".pi", "agent");
`,
};

const entry = `
export * from "./clients.ts";
export { BASE_URL } from "../lib/config.ts";
`;

const stubPlugin = {
    name: "mcp-clients-argv-secret-stubs",
    setup(build) {
        build.onResolve({ filter: /^(cross-spawn|yaml|json5)$/ }, (args) => ({
            path: args.path,
            namespace: "stub",
        }));
        build.onResolve(
            { filter: /harnesses\/(hermes|opencode|pi)\.[jt]s$/ },
            (args) => ({ path: args.path, namespace: "stub" }),
        );
        build.onResolve({ filter: /^polli-mcp-entry$/ }, () => ({
            path: "polli-mcp-entry",
            namespace: "stub",
        }));
        build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "polli-mcp-entry")
                return {
                    contents: entry,
                    loader: "js",
                    resolveDir: join(PKG, "src", "mcp"),
                };
            if (args.path === "cross-spawn")
                return { contents: spawnStub, loader: "js" };
            if (args.path === "yaml")
                return { contents: yamlStub, loader: "js" };
            if (args.path === "json5")
                return { contents: json5Stub, loader: "js" };
            const harness =
                /harnesses\/(hermes|opencode|pi)\.[jt]s$/.exec(args.path);
            if (harness) {
                const contents = harnessStubs[`${harness[1]}.ts`];
                return {
                    contents,
                    loader: "js",
                    // Keep sibling imports (node:path) resolvable.
                    resolveDir: join(PKG, "src", "harnesses"),
                };
            }
            return null;
        });
    },
};

const bundleDir = mkdtempSync(join(tmpdir(), "polli-mcp-bundle-"));
const bundlePath = join(bundleDir, "clients.bundle.mjs");
await esbuild.build({
    entryPoints: ["polli-mcp-entry"],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node20",
    outfile: bundlePath,
    plugins: [stubPlugin],
    logLevel: "silent",
});

const { BASE_URL, findClient, MCP_CLIENTS } = await import(bundlePath);

// --------------------------------------------------------------------------
// Fixture: fake CLI binaries on PATH (commandExists must pass for
// preflight/ensureCli; spawn.sync itself is stubbed, so nothing executes),
// plus one foreign server entry and one unrelated top-level key per config
// file to prove installs never clobber what they do not own.
// --------------------------------------------------------------------------

const binDir = mkdtempSync(join(tmpdir(), "polli-mcp-bins-"));
for (const name of ["claude", "gemini", "amp", "codex"]) {
    const path = join(binDir, name);
    writeFileSync(path, "#!/bin/sh\nexit 0\n");
    chmodSync(path, 0o755);
}
process.env.PATH = `${binDir}${delimiter}${process.env.PATH}`;

const SERVERS = [
    {
        id: "pollinations",
        name: "Pollinations",
        url: `${BASE_URL}/mcp/pollinations`,
    },
    { id: "ffmpeg", name: "FFmpeg", url: `${BASE_URL}/mcp/ffmpeg` },
];

const freshCtx = () => ({
    home: mkdtempSync(join(tmpdir(), "polli-mcp-home-")),
    env: {},
});

const results = [];
const check = (name, ok, detail = "") => results.push({ name, ok, detail });

const readJson = (path) => {
    try {
        return JSON.parse(readFileSync(path, "utf8"));
    } catch {
        return null;
    }
};

console.log(`polli mcp argv-secret harness`);
console.log(`  node ${process.version}, esbuild ${esbuild.version}`);
console.log(`  BASE_URL ${BASE_URL}`);
console.log(`  canary key ${CANARY}`);
console.log(`  clients under test: ${MCP_CLIENTS.map((c) => c.id).join(", ")}\n`);

// --------------------------------------------------------------------------
// The three adapters that used to pass `Authorization[:=] Bearer <key>` as a
// spawned-process argument: claude-code, gemini, amp.
// --------------------------------------------------------------------------

const scenarios = [
    {
        id: "claude-code",
        file: (ctx) => join(ctx.home, ".claude.json"),
        table: "mcpServers",
        // The exact entry shape `claude mcp add --scope user --transport http`
        // writes into ~/.claude.json (see clients.test.ts fixtures).
        entry: (server, key) => ({
            type: "http",
            url: server.url,
            headers: { Authorization: `Bearer ${key}` },
        }),
        seed: {
            theme: "dark",
            mcpServers: { notion: { url: "https://mcp.notion.com/mcp" } },
        },
    },
    {
        id: "claude-code",
        env: { CLAUDE_CONFIG_DIR: "<home>/custom-claude" },
        file: (ctx) =>
            join(ctx.env.CLAUDE_CONFIG_DIR ?? ctx.home, ".claude.json"),
        table: "mcpServers",
        entry: (server, key) => ({
            type: "http",
            url: server.url,
            headers: { Authorization: `Bearer ${key}` },
        }),
        seed: {
            mcpServers: { notion: { url: "https://mcp.notion.com/mcp" } },
        },
    },
    {
        id: "gemini",
        file: (ctx) => join(ctx.home, ".gemini", "settings.json"),
        table: "mcpServers",
        entry: (server, key) => ({
            url: server.url,
            headers: { Authorization: `Bearer ${key}` },
        }),
        seed: {
            theme: "dark",
            mcpServers: { notion: { url: "https://mcp.notion.com/mcp" } },
        },
    },
    {
        id: "amp",
        file: (ctx) => join(ctx.home, ".config", "amp", "settings.json"),
        table: "amp.mcpServers",
        entry: (server, key) => ({
            url: server.url,
            headers: { Authorization: `Bearer ${key}` },
        }),
        seed: {
            "amp.telemetry": false,
            "amp.mcpServers": { notion: { url: "https://mcp.notion.com/mcp" } },
        },
    },
    {
        id: "amp",
        env: { XDG_CONFIG_HOME: "<home>/xdg" },
        file: (ctx) =>
            join(
                ctx.env.XDG_CONFIG_HOME ?? join(ctx.home, ".config"),
                "amp",
                "settings.json",
            ),
        table: "amp.mcpServers",
        entry: (server, key) => ({
            url: server.url,
            headers: { Authorization: `Bearer ${key}` },
        }),
        seed: {
            "amp.mcpServers": { notion: { url: "https://mcp.notion.com/mcp" } },
        },
    },
];

for (const scenario of scenarios) {
    const { id, table } = scenario;
    const ctx = freshCtx();
    if (scenario.env) {
        for (const [name, value] of Object.entries(scenario.env)) {
            ctx.env[name] = value.replaceAll("<home>", ctx.home);
        }
    }
    const label =
        scenario.env === undefined
            ? id
            : `${id} [${Object.keys(scenario.env).join(",")} override]`;
    const client = findClient(id);
    if (!client) {
        check(`${label}: adapter exists`, false, "findClient returned undefined");
        continue;
    }
    const filePath = scenario.file(ctx);
    mkdirSync(dirname(filePath), { recursive: true });
    // Seed world-readable so the check proves installs tighten it to 0600.
    writeFileSync(filePath, `${JSON.stringify(scenario.seed, null, 2)}\n`, {
        mode: 0o644,
    });

    globalThis.__polliSpawnCalls = [];
    await client.install(ctx, SERVERS, CANARY);
    const calls = globalThis.__polliSpawnCalls ?? [];
    const argvLines = calls.map(
        (call) => `${call.command} ${call.args.join(" ")}`,
    );

    check(
        `${label}: SECURITY — the key never appears in spawned-process argv`,
        !calls.some((call) => call.args.join(" ").includes(CANARY)),
        argvLines.join("\n"),
    );
    check(
        `${label}: SECURITY — the key is absent from the whole spawn record (argv/env/opts)`,
        !JSON.stringify(calls).includes(CANARY),
        JSON.stringify(calls, null, 2),
    );

    const config = readJson(filePath);
    const entryOk = (key) =>
        config !== null &&
        SERVERS.every(
            (server) =>
                JSON.stringify(config[table]?.[server.id]) ===
                JSON.stringify(scenario.entry(server, key)),
        );
    check(
        `${label}: the key is delivered via the config file (${filePath})`,
        entryOk(CANARY),
        config === null ? "<config file not written>" : JSON.stringify(config),
    );
    check(
        `${label}: the config file is rewritten 0600 (owner-only key)`,
        (statSync(filePath).mode & 0o777) === 0o600,
        `mode ${((statSync(filePath).mode & 0o777) >>> 0).toString(8)}`,
    );
    check(
        `${label}: foreign entry and unrelated config survive the install`,
        config !== null &&
            JSON.stringify(config[table]?.notion) ===
                JSON.stringify(scenario.seed[table].notion) &&
            "theme" in scenario.seed === "theme" in config &&
            "amp.telemetry" in scenario.seed === "amp.telemetry" in config,
        config === null ? "<config file not written>" : JSON.stringify(config),
    );
    check(
        `${label}: status() reports the installed server ids`,
        JSON.stringify(client.status(ctx).installed.sort()) ===
            JSON.stringify(SERVERS.map((s) => s.id).sort()),
        JSON.stringify(client.status(ctx)),
    );
    check(
        `${label}: existingKey() recovers the key for reinstalls`,
        client.existingKey?.(ctx) === CANARY,
        String(client.existingKey?.(ctx)),
    );

    // Reinstall with a rotated key must refresh the stored header.
    await client.install(ctx, SERVERS, "sk_rotated_2nd");
    const rotated = readJson(filePath);
    check(
        `${label}: reinstall with a rotated key updates the stored header`,
        SERVERS.every((server) => {
            const value = rotated?.[table]?.[server.id]?.headers?.Authorization;
            return value === "Bearer sk_rotated_2nd";
        }),
        JSON.stringify(rotated?.[table] ?? null),
    );

    const removed = await client.remove(ctx);
    const afterRemove = readJson(filePath);
    check(
        `${label}: remove() removes owned entries and keeps foreign ones`,
        JSON.stringify(removed?.removed?.sort()) ===
            JSON.stringify(SERVERS.map((s) => s.id).sort()) &&
            afterRemove?.[table]?.notion !== undefined,
        JSON.stringify(afterRemove?.[table] ?? null),
    );
}

// --------------------------------------------------------------------------
// Control: codex already does it right — `--bearer-token-env-var` in argv and
// the key itself only in ~/.codex/.env. It must keep working untouched.
// --------------------------------------------------------------------------

{
    const ctx = freshCtx();
    const codex = findClient("codex");
    globalThis.__polliSpawnCalls = [];
    await codex.install(ctx, SERVERS, CANARY);
    const calls = globalThis.__polliSpawnCalls ?? [];
    const adds = calls.filter(
        (call) =>
            call.command === "codex" &&
            call.args[0] === "mcp" &&
            call.args[1] === "add",
    );
    check(
        "codex (CONTROL): still spawns `mcp add` with the server id/url and --bearer-token-env-var",
        adds.length === SERVERS.length &&
            SERVERS.every(
                (server) =>
                    adds.some(
                        (call) =>
                            call.args.includes(server.id) &&
                            call.args.includes(server.url),
                    ),
            ) &&
            adds.every(
                (call) =>
                    call.args.includes("--bearer-token-env-var") &&
                    call.args.includes("POLLI_MCP_CODEX_API_KEY"),
            ),
        calls
            .map((call) => `${call.command} ${call.args.join(" ")}`)
            .join("\n"),
    );
    check(
        "codex (CONTROL): the key is never in argv and lands in ~/.codex/.env",
        !JSON.stringify(calls).includes(CANARY) &&
            readFileSync(join(ctx.home, ".codex", ".env"), "utf8").includes(
                `POLLI_MCP_CODEX_API_KEY=${CANARY}`,
            ),
        JSON.stringify(calls),
    );
}

// --------------------------------------------------------------------------
// Report
// --------------------------------------------------------------------------

const failures = results.filter((result) => !result.ok);
for (const result of results) {
    const detail = result.ok
        ? ""
        : `\n         ${String(result.detail).split("\n").join("\n         ")}`;
    console.log(`${result.ok ? "  [PASS]" : "[FAIL]"} ${result.name}${detail}`);
}
console.log(
    `\n${results.length - failures.length}/${results.length} checks passed` +
        (failures.length > 0
            ? " — FAILING (this is the RED state on unpatched code)"
            : " — GREEN"),
);
process.exit(failures.length > 0 ? 1 : 0);
