#!/usr/bin/env node
// Pinned, secret-screening Discord relay for the community monitor.
//
// Replaces the stock `mcp-discord` server for this box. The monitor cycle
// reads untrusted text (Discord messages, community-model probe output), so
// its Discord surface must not accept caller-chosen destinations or bytes:
//
//   - destinations are enums resolved to fixed channel ids (env-overridable),
//     never a channelId from the caller,
//   - outbound messages are screened against the box's real secret values
//     (DISCORD_TOKEN / POLLI_TOKEN / TB_TOKEN, raw and base64/hex/percent
//     encodings) and refused when they contain one,
//   - no attachments, no embeds — markdown text only, like the panels
//     CYCLE.md posts,
//   - a hard per-process post budget backs the "max 2 messages per cycle"
//     rule with an enforced cap.
//
// The process runs as an MCP server spawned by Claude Code, outside the Bash
// sandbox (that is how it can see DISCORD_TOKEN while sandboxed shell
// commands cannot), so it must stay minimal and dependency-free.

import readline from "node:readline";

const API_BASE = process.env.DISCORD_API_BASE ?? "https://discord.com/api/v10";

// Fixed destinations. The ids are the public monitor channels already listed
// in CYCLE.md; env overrides exist for staging setups.
const CHANNELS = {
    "community-models": {
        id: process.env.MONITOR_CHANNEL_COMMUNITY ?? "1522236212666961930",
        access: "read+write",
    },
    "models-legacy": {
        id: process.env.MONITOR_CHANNEL_MODELS ?? "1451926412771594312",
        access: "read",
    },
    "community-thread": {
        id: process.env.MONITOR_CHANNEL_THREAD ?? "1521876416440827996",
        access: "read",
    },
    alerts: {
        id: process.env.MONITOR_CHANNEL_ALERTS ?? "1521913038188314814",
        access: "write",
    },
};

const POST_TARGETS = {
    community: "community-models",
    alerts: "alerts",
};

const READ_CHANNELS = ["community-models", "models-legacy", "community-thread"];

// Hard cap per process. CYCLE.md budgets 2 messages per cycle; 4 leaves room
// for the first-run line and a maintainer question without allowing spam.
const MAX_POSTS_PER_PROCESS = 4;
const MAX_MESSAGE_CHARS = 2000;

// Values this process must never let leave the box. The secrets come from the
// service environment (the same .env loop.sh sources); anything non-empty is
// screened in raw and common encoded forms so an injected cycle cannot
// smuggle a token out through a "harmless" transformation.
const PROTECTED_VALUES = [
    process.env.DISCORD_TOKEN,
    process.env.POLLI_TOKEN,
    process.env.TB_TOKEN,
].filter((value) => typeof value === "string" && value.length >= 8);

function encodingsOf(value) {
    const forms = new Set([value]);
    const buffer = Buffer.from(value, "utf8");
    forms.add(buffer.toString("base64"));
    forms.add(buffer.toString("base64url"));
    forms.add(buffer.toString("hex"));
    forms.add(encodeURIComponent(value));
    return [...forms];
}

const PROTECTED_FORMS = PROTECTED_VALUES.flatMap(encodingsOf);

// Split-chunk hardening: an injected cycle could try to smuggle a secret in
// contiguous pieces. Screen every 24-character window of each protected form
// too, so any contiguous quarter of a token is refused as well. The forms are
// high-entropy, so a window never matches legitimate leaderboard text.
const WINDOW = 24;
const PROTECTED_WINDOWS = PROTECTED_FORMS.flatMap((form) => {
    if (form.length <= WINDOW) {
        return [];
    }
    const windows = [];
    for (let i = 0; i + WINDOW <= form.length; i += 1) {
        windows.push(form.slice(i, i + WINDOW));
    }
    return windows;
});

export function screenOutbound(text) {
    if (typeof text !== "string") {
        return { ok: false, reason: "message must be a string" };
    }
    if (text.length > MAX_MESSAGE_CHARS) {
        return {
            ok: false,
            reason: `message exceeds ${MAX_MESSAGE_CHARS} characters`,
        };
    }
    for (const form of [...PROTECTED_FORMS, ...PROTECTED_WINDOWS]) {
        if (text.includes(form)) {
            return {
                ok: false,
                reason: "message contains a protected secret value (raw or encoded); refusing to post",
            };
        }
    }
    return { ok: true };
}

function channelForRead(name) {
    const channel = CHANNELS[name];
    if (!channel || channel.access === "write") {
        throw new Error(
            `unknown read channel "${name}"; allowed: ${READ_CHANNELS.join(", ")}`,
        );
    }
    return channel;
}

function channelForPost(target) {
    const name = POST_TARGETS[target];
    if (!name) {
        throw new Error(
            `unknown post target "${target}"; allowed: ${Object.keys(POST_TARGETS).join(", ")}`,
        );
    }
    const channel = CHANNELS[name];
    if (channel.access === "read") {
        throw new Error(`channel "${name}" is read-only for the monitor`);
    }
    return channel;
}

async function discordFetch(path, init = {}, fetchImpl = fetch) {
    const response = await fetchImpl(`${API_BASE}${path}`, {
        ...init,
        headers: {
            Authorization: `Bot ${process.env.DISCORD_TOKEN ?? ""}`,
            "Content-Type": "application/json",
            ...(init.headers ?? {}),
        },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(
            `discord api ${response.status}: ${JSON.stringify(body).slice(0, 300)}`,
        );
    }
    return body;
}

let postsThisProcess = 0;

export async function postMessage(
    { target, message, replyToMessageId },
    fetchImpl = fetch,
) {
    const channel = channelForPost(target);
    const screening = screenOutbound(message);
    if (!screening.ok) {
        throw new Error(screening.reason);
    }
    if (postsThisProcess >= MAX_POSTS_PER_PROCESS) {
        throw new Error(
            `post budget of ${MAX_POSTS_PER_PROCESS} messages for this cycle is exhausted`,
        );
    }
    const payload = { content: message };
    if (typeof replyToMessageId === "string" && replyToMessageId) {
        payload.message_reference = { message_id: replyToMessageId };
    }
    postsThisProcess += 1;
    return discordFetch(
        `/channels/${channel.id}/messages`,
        { method: "POST", body: JSON.stringify(payload) },
        fetchImpl,
    );
}

export async function readMessages(
    { channel: channelName, limit },
    fetchImpl = fetch,
) {
    const channel = channelForRead(channelName);
    const bounded = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const messages = await discordFetch(
        `/channels/${channel.id}/messages?limit=${bounded}`,
        {},
        fetchImpl,
    );
    if (!Array.isArray(messages)) {
        throw new Error("discord api returned a non-array message list");
    }
    return messages.map((message) => ({
        id: message.id,
        channel: channelName,
        author: {
            id: message.author?.id ?? null,
            name:
                message.author?.global_name ?? message.author?.username ?? null,
        },
        content: message.content ?? "",
        timestamp: message.timestamp ?? null,
    }));
}

export const TOOL_DEFINITIONS = [
    {
        name: "discord_post",
        description:
            "Post a markdown message to a fixed monitor channel. Destinations are pinned server-side; messages are screened against the box's secret values and refused when they contain one. No attachments or embeds.",
        inputSchema: {
            type: "object",
            properties: {
                target: {
                    type: "string",
                    enum: Object.keys(POST_TARGETS),
                    description:
                        "community = #dev-community-models (status, leaderboards, replies); alerts = #dev-agentstream (official-model alerts)",
                },
                message: {
                    type: "string",
                    description: "Message content (markdown, <= 2000 chars)",
                },
                replyToMessageId: {
                    type: "string",
                    description:
                        "Optional message id from discord_read to reply to.",
                },
            },
            required: ["target", "message"],
            additionalProperties: false,
        },
    },
    {
        name: "discord_read",
        description:
            "Read recent messages from one of the fixed monitored channels. Channel ids are pinned server-side.",
        inputSchema: {
            type: "object",
            properties: {
                channel: {
                    type: "string",
                    enum: READ_CHANNELS,
                    description:
                        "community-models = #dev-community-models; models-legacy = #dev-models (stray replies); community-thread = the community-models thread",
                },
                limit: {
                    type: "number",
                    description:
                        "How many messages to read (1-50, default 20).",
                },
            },
            required: ["channel"],
            additionalProperties: false,
        },
    },
];

async function callTool(name, args, fetchImpl) {
    if (name === "discord_post") {
        await postMessage(args, fetchImpl);
        return `posted to ${args.target}`;
    }
    if (name === "discord_read") {
        const messages = await readMessages(args, fetchImpl);
        return JSON.stringify(messages);
    }
    throw new Error(`unknown tool "${name}"`);
}

export async function handleRequest(request, fetchImpl = fetch) {
    const { id, method, params } = request;
    const respond = (result) => ({ jsonrpc: "2.0", id, result });
    const fail = (code, message) => ({
        jsonrpc: "2.0",
        id,
        error: { code, message },
    });

    switch (method) {
        case "initialize":
            return respond({
                protocolVersion: params?.protocolVersion ?? "2024-11-05",
                capabilities: { tools: {} },
                serverInfo: { name: "discord-relay", version: "1.0.0" },
            });
        case "ping":
            return respond({});
        case "tools/list":
            return respond({ tools: TOOL_DEFINITIONS });
        case "tools/call": {
            try {
                const text = await callTool(
                    params?.name,
                    params?.arguments ?? {},
                    fetchImpl,
                );
                return respond({ content: [{ type: "text", text }] });
            } catch (error) {
                return respond({
                    content: [
                        {
                            type: "text",
                            text: `relay refused: ${error?.message ?? error}`,
                        },
                    ],
                    isError: true,
                });
            }
        }
        default:
            if (method?.startsWith("notifications/")) {
                return null;
            }
            return fail(-32601, `method not found: ${method}`);
    }
}

function main() {
    const rl = readline.createInterface({ input: process.stdin });
    rl.on("line", (line) => {
        line = line.trim();
        if (!line) {
            return;
        }
        let request;
        try {
            request = JSON.parse(line);
        } catch {
            return;
        }
        handleRequest(request)
            .then((response) => {
                if (response) {
                    process.stdout.write(`${JSON.stringify(response)}\n`);
                }
            })
            .catch((error) => {
                process.stdout.write(
                    `${JSON.stringify({
                        jsonrpc: "2.0",
                        id: request?.id ?? null,
                        error: {
                            code: -32603,
                            message: String(error?.message ?? error),
                        },
                    })}\n`,
                );
            });
    });
}

if (
    process.argv[1]?.endsWith("discord-relay.mjs") &&
    !process.env.RELAY_NO_MAIN
) {
    main();
}
