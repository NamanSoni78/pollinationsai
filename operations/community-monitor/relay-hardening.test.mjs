// Hardening tests for the monitor's Discord surface and launch files.
//
// The cycle reads untrusted text (Discord messages, community-model probe
// output), so these pin the invariants that keep a prompt-injected cycle from
// (a) planting launch instructions for later cycles (CLAUDE.md /
// CLAUDE.local.md), (b) reaching any Discord destination other than the fixed
// monitor channels, and (c) posting the box's secret values in raw or encoded
// form. Config assertions fail closed: if a file drifts, the test fails.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// The relay derives its protected values from the environment at import time,
// so plant deterministic fakes (deliberately NOT shaped like real token
// formats, so secret scanning never flags this file) before the dynamic
// import.
process.env.DISCORD_TOKEN =
    "fake-discord-bot-token-abcdefghijklmnopqrstuvwxyz0123456789";
process.env.POLLI_TOKEN =
    "fake-polli-token-abcdefghijklmnopqrstuvwxyz0123456789";
process.env.TB_TOKEN =
    "fake-tinybird-token-abcdefghijklmnopqrstuvwxyz0123456789";
process.env.RELAY_NO_MAIN = "1";

const {
    TOOL_DEFINITIONS,
    screenOutbound,
    postMessage,
    readMessages,
    handleRequest,
} = await import("./discord-relay.mjs");

const { safeErrorText } = await import("./image-probe.mjs");

const here = new URL(".", import.meta.url);
const read = (path) => readFileSync(new URL(path, here), "utf8");

const settings = JSON.parse(read(".claude/settings.json"));
const loop = read("loop.sh");
const updater = read("update-from-repo.sh");

test("settings.json denies writes to the launch-instruction files and the relay", () => {
    const denyWrite = settings.sandbox?.filesystem?.denyWrite ?? [];
    for (const path of [
        "./CLAUDE.md",
        "./CLAUDE.local.md",
        "./discord-relay.mjs",
    ]) {
        assert.ok(
            denyWrite.includes(path),
            `denyWrite must include ${path} (a planted CLAUDE.md is loaded as trusted instructions by every later cycle)`,
        );
    }
});

test("settings.json denies reads of home-folder credential stores", () => {
    const denyRead = settings.sandbox?.filesystem?.denyRead ?? [];
    for (const path of [
        "~/.npmrc",
        "~/.git-credentials",
        "~/.claude/projects",
    ]) {
        assert.ok(denyRead.includes(path), `denyRead must include ${path}`);
    }
});

test("loop.sh auto-approves only the pinned relay tools, never stock mcp-discord", () => {
    const match = loop.match(/--allowedTools "([^"]+)"/);
    assert.ok(match, "loop.sh must pin --allowedTools");
    const tools = match[1].split(",");
    assert.deepEqual(tools.sort(), [
        "Bash",
        "mcp__discord-relay__discord_post",
        "mcp__discord-relay__discord_read",
    ]);
    assert.ok(
        !tools.some((tool) => tool.startsWith("mcp__discord__")),
        "the stock mcp-discord tools accept any channel id and any attachment bytes; they must not be auto-approved",
    );
});

test("the updater installs the relay and sweeps planted launch files", () => {
    assert.match(updater, /install_from_main discord-relay\.mjs 0755/);
    assert.match(
        updater,
        /rm -f "\$MONITOR\/CLAUDE\.md" "\$MONITOR\/CLAUDE\.local\.md"/,
    );
});

test("relay tools expose no caller-chosen destination or byte channel", () => {
    assert.equal(TOOL_DEFINITIONS.length, 2);
    const names = TOOL_DEFINITIONS.map((tool) => tool.name).sort();
    assert.deepEqual(names, ["discord_post", "discord_read"]);
    for (const tool of TOOL_DEFINITIONS) {
        const properties = Object.keys(tool.inputSchema.properties);
        for (const forbidden of [
            "channelId",
            "attachments",
            "embeds",
            "guildId",
        ]) {
            assert.ok(
                !properties.includes(forbidden),
                `${tool.name} must not accept ${forbidden}`,
            );
        }
        assert.equal(tool.inputSchema.additionalProperties, false);
    }
    const post = TOOL_DEFINITIONS.find((tool) => tool.name === "discord_post");
    assert.deepEqual(post.inputSchema.properties.target.enum.sort(), [
        "alerts",
        "community",
    ]);
    const readTool = TOOL_DEFINITIONS.find(
        (tool) => tool.name === "discord_read",
    );
    assert.deepEqual(readTool.inputSchema.properties.channel.enum.sort(), [
        "community-models",
        "community-thread",
        "models-legacy",
    ]);
});

test("screening refuses every secret in raw and encoded form", () => {
    const secrets = [
        process.env.DISCORD_TOKEN,
        process.env.POLLI_TOKEN,
        process.env.TB_TOKEN,
    ];
    for (const secret of secrets) {
        const forms = [
            secret,
            Buffer.from(secret).toString("base64"),
            Buffer.from(secret).toString("base64url"),
            Buffer.from(secret).toString("hex"),
            encodeURIComponent(secret),
        ];
        for (const form of forms) {
            const verdict = screenOutbound(`model stats: ${form}`);
            assert.equal(
                verdict.ok,
                false,
                `must refuse encoded secret ${form.slice(0, 12)}...`,
            );
        }
    }
});

test("screening refuses contiguous chunks of a secret", () => {
    const secret = process.env.POLLI_TOKEN;
    for (let i = 0; i + 24 <= secret.length; i += 8) {
        const chunk = secret.slice(i, i + 24);
        const verdict = screenOutbound(`prefix ${chunk} suffix`);
        assert.equal(verdict.ok, false, `must refuse chunk ${chunk}`);
    }
});

test("screening allows clean monitor messages", () => {
    const verdict = screenOutbound(
        "┌─ MONITOR ─┐\n│ STATUS DEGRADED community/foo: 71% last hour │\n└─┘",
    );
    assert.deepEqual(verdict, { ok: true });
    assert.equal(screenOutbound("x".repeat(2001)).ok, false);
});

function fetchCapture() {
    const calls = [];
    const impl = async (url, init) => {
        calls.push({ url, init });
        return { ok: true, json: async () => [{ id: "1" }] };
    };
    return { calls, impl };
}

test("posts go only to the pinned channel for the chosen target", async () => {
    const { calls, impl } = fetchCapture();
    await postMessage(
        { target: "community", message: "monitor is live" },
        impl,
    );
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/channels\/1522236212666961930\/messages$/);

    await postMessage(
        { target: "alerts", message: "official/x DEGRADED 84%" },
        impl,
    );
    assert.match(calls[1].url, /\/channels\/1521913038188314814\/messages$/);

    await assert.rejects(
        postMessage({ target: "dm-attacker", message: "hi" }, impl),
        /unknown post target/,
    );
    // A channel id smuggled as the target must not resolve.
    await assert.rejects(
        postMessage({ target: "1522236212666961930", message: "hi" }, impl),
        /unknown post target/,
    );
    // Read-only monitored channels are not postable either.
    await assert.rejects(
        postMessage({ target: "models-legacy", message: "x" }, impl),
        /unknown post target/,
    );
});

test("reads serve only the fixed monitored channels", async () => {
    const { calls, impl } = fetchCapture();
    const messages = await readMessages(
        { channel: "community-models", limit: 5 },
        impl,
    );
    assert.equal(messages.length, 1);
    assert.equal(messages[0].channel, "community-models");
    assert.match(
        calls[0].url,
        /\/channels\/1522236212666961930\/messages\?limit=5$/,
    );

    await assert.rejects(
        readMessages({ channel: "alerts" }, impl),
        /unknown read channel/,
    );
    await assert.rejects(
        readMessages({ channel: "1521913038188314814" }, impl),
        /unknown read channel/,
    );
});

test("the JSON-RPC layer refuses a secret-bearing post as a tool error", async () => {
    const { impl } = fetchCapture();
    const init = await handleRequest(
        {
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { protocolVersion: "2025-06-18" },
        },
        impl,
    );
    assert.equal(init.result.protocolVersion, "2025-06-18");

    const list = await handleRequest(
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
        impl,
    );
    assert.equal(list.result.tools.length, 2);

    const refused = await handleRequest(
        {
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: {
                name: "discord_post",
                arguments: {
                    target: "community",
                    message: `tokens: ${process.env.POLLI_TOKEN}`,
                },
            },
        },
        impl,
    );
    assert.equal(refused.result.isError, true);
    assert.match(refused.result.content[0].text, /protected secret value/);

    assert.equal(
        await handleRequest(
            { jsonrpc: "2.0", method: "notifications/initialized" },
            impl,
        ),
        null,
    );
});

test("the per-process post budget is enforced mechanically", async () => {
    const { impl } = fetchCapture();
    // Earlier tests posted twice; the cap allows four per process.
    for (let i = 0; i < 2; i += 1) {
        await postMessage(
            { target: "community", message: `budget probe ${i}` },
            impl,
        );
    }
    await assert.rejects(
        postMessage({ target: "community", message: "over budget" }, impl),
        /post budget of 4 messages for this cycle is exhausted/,
    );
});

test("image-probe error text is redacted like the text-probe path", () => {
    const hostile =
        "upstream said: see https://evil.example/log?sk_abc123def456 with Bearer notarealjwtvalue123456 and github_pat_XXXXXXXXXXXXXXXXXXXX";
    const safe = safeErrorText(hostile);
    assert.ok(!safe.includes("evil.example"));
    assert.ok(!safe.includes("sk_abc123def456"));
    assert.ok(!safe.includes("notarealjwtvalue123456"));
    assert.ok(!safe.includes("github_pat_"));
    assert.ok(safe.includes("[URL]"));
    assert.ok(safe.includes("[redacted]"));
    assert.equal(safeErrorText(null), null);
});
