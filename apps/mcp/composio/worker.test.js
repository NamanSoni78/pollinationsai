import assert from "node:assert/strict";
import test from "node:test";
import {
    MCP_USAGE_HEADERS,
    MCP_USER_ID_HEADER,
} from "../../../shared/registry/mcp.ts";
import { createWorker } from "./worker.js";

function createHarness(toolStatus = 200) {
    const calls = [];
    const worker = createWorker({
        fetchImpl: async (url, init) => {
            const parsed = new URL(url);
            calls.push({ url: parsed, init });
            assert.equal(
                new Headers(init.headers).get("x-api-key"),
                "test-key",
            );
            if (
                parsed.pathname.endsWith("/tool_router/session") &&
                init.method === "POST"
            ) {
                return Response.json({
                    session_id: "trs_user_1",
                    mcp: {
                        url: "https://app.composio.test/tool_router/v3/trs_user_1/mcp",
                    },
                });
            }
            if (parsed.pathname.endsWith("/tool_router/session/trs_user_1")) {
                return Response.json({
                    session_id: "trs_user_1",
                    mcp: {
                        url: "https://app.composio.test/tool_router/v3/trs_user_1/mcp",
                    },
                    config: { user_id: "user-1" },
                });
            }
            if (parsed.host === "app.composio.test") {
                const payload = await new Response(init.body).json();
                const headers = new Headers({
                    "Content-Type": "application/json",
                    "mcp-session-id": "upstream-session",
                });
                if (payload.method === "initialize") {
                    return Response.json(
                        {
                            jsonrpc: "2.0",
                            id: payload.id,
                            result: {
                                protocolVersion: "2025-06-18",
                                capabilities: { tools: {} },
                                serverInfo: {
                                    name: "composio",
                                    version: "1.0.0",
                                },
                            },
                        },
                        { headers },
                    );
                }
                return Response.json(
                    {
                        jsonrpc: "2.0",
                        id: payload.id,
                        result: {
                            content: [{ type: "text", text: "executed" }],
                        },
                    },
                    { headers, status: toolStatus },
                );
            }
            return new Response("Not found", { status: 404 });
        },
    });
    return { calls, env: { COMPOSIO_API_KEY: "test-key" }, worker };
}

test("thin-proxies the generic Composio router and reports executed actions", async () => {
    const { calls, env, worker } = createHarness();
    const initialize = await worker.fetch(
        new Request("https://composio.internal", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                [MCP_USER_ID_HEADER]: "user-1",
            },
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "initialize",
                params: {
                    protocolVersion: "2025-06-18",
                    capabilities: {},
                    clientInfo: { name: "test", version: "1" },
                },
            }),
        }),
        env,
    );
    assert.equal(initialize.status, 200);
    const sessionId = initialize.headers.get("mcp-session-id");
    assert.ok(sessionId);

    const call = await worker.fetch(
        new Request("https://composio.internal", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                [MCP_USER_ID_HEADER]: "user-1",
                "mcp-session-id": sessionId,
            },
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 2,
                method: "tools/call",
                params: {
                    name: "COMPOSIO_MULTI_EXECUTE_TOOL",
                    arguments: {
                        tools: [
                            { slug: "GITHUB_CREATE_AN_ISSUE", arguments: {} },
                            { slug: "GITHUB_ADD_A_COMMENT", arguments: {} },
                        ],
                    },
                },
            }),
        }),
        env,
    );
    assert.equal(call.status, 200);
    assert.equal(call.headers.get(MCP_USAGE_HEADERS.cost), "0.0004");
    assert.equal(call.headers.get(MCP_USAGE_HEADERS.adjustmentUnits), "2");
    const sessionRequest = calls.find(({ url }) =>
        url.pathname.endsWith("/tool_router/session"),
    );
    assert.deepEqual(JSON.parse(sessionRequest.init.body), {
        user_id: "user-1",
        manage_connections: {
            enable: true,
            enable_wait_for_connections: false,
            enable_connection_removal: false,
        },
        sandbox: { enable: false },
    });
    const proxiedCalls = calls.filter(
        ({ url }) => url.host === "app.composio.test",
    );
    assert.equal(proxiedCalls.length, 2);
    assert.equal(
        new Headers(proxiedCalls[0].init.headers).get("x-api-key"),
        "test-key",
    );
    assert.equal(
        new Headers(proxiedCalls[1].init.headers).get("mcp-session-id"),
        "upstream-session",
    );
});

for (const [name, status] of [
    ["COMPOSIO_SEARCH_TOOLS", 200],
    ["COMPOSIO_MANAGE_CONNECTIONS", 200],
    ["COMPOSIO_GET_TOOL_SCHEMAS", 200],
    ["COMPOSIO_MULTI_EXECUTE_TOOL", 503],
]) {
    test(`records ${name} HTTP ${status} without charging`, async () => {
        const { worker, env } = createHarness(status);
        const response = await worker.fetch(
            new Request("https://composio.internal", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    [MCP_USER_ID_HEADER]: "user-1",
                    "mcp-session-id": btoa(
                        JSON.stringify(["trs_user_1", "upstream-session"]),
                    ),
                },
                body: JSON.stringify({
                    jsonrpc: "2.0",
                    id: 2,
                    method: "tools/call",
                    params: { name, arguments: {} },
                }),
            }),
            env,
        );
        assert.equal(response.status, status);
        assert.equal(response.headers.get(MCP_USAGE_HEADERS.tool), name);
        assert.equal(response.headers.get(MCP_USAGE_HEADERS.cost), "0");
        assert.equal(
            response.headers.get(MCP_USAGE_HEADERS.adjustmentUnits),
            "0",
        );
        assert.equal(
            response.headers.get(MCP_USAGE_HEADERS.status),
            String(status),
        );
    });
}

test("records tool requests rejected before reaching Composio without charging", async () => {
    const { worker, env, calls } = createHarness();
    const response = await worker.fetch(
        new Request("https://composio.internal", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                [MCP_USER_ID_HEADER]: "user-1",
            },
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 2,
                method: "tools/call",
                params: { name: "COMPOSIO_MULTI_EXECUTE_TOOL", arguments: {} },
            }),
        }),
        env,
    );
    assert.equal(response.status, 400);
    assert.equal(response.headers.get(MCP_USAGE_HEADERS.status), "400");
    assert.equal(response.headers.get(MCP_USAGE_HEADERS.cost), "0");
    assert.equal(calls.length, 0);
});

test("creates a hosted connection link with the current session contract", async () => {
    const requests = [];
    const worker = createWorker({
        fetchImpl: async (url, init) => {
            requests.push({ url: new URL(url), init });
            if (new URL(url).pathname.endsWith("/tool_router/session")) {
                return Response.json({ session_id: "trs_user_1" });
            }
            return Response.json({ redirect_url: "https://connect.example" });
        },
    });
    const response = await worker.fetch(
        new Request("https://composio.internal/connections", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                [MCP_USER_ID_HEADER]: "user-1",
            },
            body: JSON.stringify({
                toolkit: "googledrive",
                callbackUrl: "https://staging.enter.pollinations.ai/account",
            }),
        }),
        { COMPOSIO_API_KEY: "test-key" },
    );

    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(requests[0].init.body), {
        user_id: "user-1",
        toolkits: { enable: ["googledrive"] },
        manage_connections: { enable: false },
        sandbox: { enable: false },
    });
    assert.deepEqual(await response.json(), {
        redirectUrl: "https://connect.example",
    });
});

test("includes toolkit descriptions with connected accounts", async () => {
    const requests = [];
    const worker = createWorker({
        fetchImpl: async (url, init) => {
            const parsed = new URL(url);
            requests.push({ url: parsed, init });
            if (parsed.pathname.endsWith("/connected_accounts")) {
                return Response.json({
                    items: [
                        {
                            id: "ca_github",
                            toolkit: { slug: "github" },
                            alias: "octocat",
                            status: "ACTIVE",
                        },
                    ],
                });
            }
            if (parsed.pathname.endsWith("/toolkits/multi")) {
                return Response.json({
                    items: [
                        {
                            slug: "github",
                            name: "GitHub",
                            meta: {
                                description: "Code hosting",
                                logo: "https://logos.composio.test/github",
                            },
                        },
                    ],
                });
            }
            return new Response("Not found", { status: 404 });
        },
    });

    const response = await worker.fetch(
        new Request("https://composio.internal/connections", {
            headers: { [MCP_USER_ID_HEADER]: "user-1" },
        }),
        { COMPOSIO_API_KEY: "test-key" },
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        data: [
            {
                id: "ca_github",
                toolkit: "github",
                name: "GitHub",
                description: "Code hosting",
                logo: "https://logos.composio.test/github",
                alias: "octocat",
                status: "ACTIVE",
            },
        ],
    });
    assert.deepEqual(JSON.parse(requests[1].init.body), {
        toolkits: ["github"],
    });
});

test("passes AbortSignal timeouts to both Composio API and MCP router fetches", async () => {
    const inits = [];
    const worker = createWorker({
        fetchImpl: async (url, init) => {
            inits.push({ url: String(url), init });
            if (String(url).includes("/tool_router/session")) {
                return Response.json({
                    session_id: "sess_timeout_check",
                    mcp: { url: "https://app.composio.test/mcp" },
                });
            }
            return Response.json(
                { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-06-18" } },
                { headers: { "mcp-session-id": "upstream-1" } },
            );
        },
    });

    const response = await worker.fetch(
        new Request("https://composio.internal/", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                [MCP_USER_ID_HEADER]: "user-timeout",
            },
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "initialize",
                params: {
                    protocolVersion: "2025-06-18",
                    capabilities: {},
                    clientInfo: { name: "test", version: "1" },
                },
            }),
        }),
        { COMPOSIO_API_KEY: "test-key" },
    );

    assert.equal(response.status, 200);
    assert.equal(inits.length, 2);
    assert.ok(inits[0].init.signal instanceof AbortSignal);
    assert.equal(inits[0].init.redirect, "manual");
    assert.ok(inits[1].init.signal instanceof AbortSignal);
    assert.equal(inits[1].init.redirect, "manual");
});

test("aborts stalled Composio MCP router fetch and emits zero-cost 502 receipt", async () => {
    let mcpCalls = 0;
    const worker = createWorker({
        mcpTimeoutMs: 25,
        fetchImpl: async (url, init) => {
            if (String(url).includes("/tool_router/session")) {
                return Response.json({
                    session_id: "sess_stall",
                    config: { user_id: "user-stall" },
                    mcp: { url: "https://app.composio.test/mcp" },
                });
            }
            mcpCalls += 1;
            if (mcpCalls === 1) {
                return Response.json(
                    { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-06-18" } },
                    { headers: { "mcp-session-id": "upstream-stall" } },
                );
            }
            return new Promise((_resolve, reject) => {
                init.signal.addEventListener("abort", () => {
                    reject(init.signal.reason ?? new Error("aborted"));
                });
            });
        },
    });

    const initResp = await worker.fetch(
        new Request("https://composio.internal/", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                [MCP_USER_ID_HEADER]: "user-stall",
            },
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "initialize",
                params: {
                    protocolVersion: "2025-06-18",
                    capabilities: {},
                    clientInfo: { name: "test", version: "1" },
                },
            }),
        }),
        { COMPOSIO_API_KEY: "test-key" },
    );
    const sessionId = initResp.headers.get("mcp-session-id");

    const response = await worker.fetch(
        new Request("https://composio.internal/", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                [MCP_USER_ID_HEADER]: "user-stall",
                "mcp-session-id": sessionId,
            },
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 2,
                method: "tools/call",
                params: { name: "COMPOSIO_MULTI_EXECUTE_TOOL", arguments: {} },
            }),
        }),
        { COMPOSIO_API_KEY: "test-key" },
    );

    assert.equal(response.status, 502);
    assert.equal(response.headers.get("x-pollinations-mcp-status"), "502");
    assert.equal(response.headers.get("x-pollinations-mcp-cost"), "0");
});

test("cancels oversized Composio API response stream before full buffering", async () => {
    let chunksPulled = 0;
    let cancelled = false;
    const worker = createWorker({
        maxApiResponseBytes: 1024,
        fetchImpl: async () => {
            const stream = new ReadableStream(
                {
                    pull(controller) {
                        chunksPulled += 1;
                        controller.enqueue(new Uint8Array(512).fill(65));
                    },
                    cancel() {
                        cancelled = true;
                    },
                },
                { highWaterMark: 1 },
            );
            return new Response(stream, {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        },
    });

    const response = await worker.fetch(
        new Request("https://composio.internal/connections", {
            headers: { [MCP_USER_ID_HEADER]: "user-oom" },
        }),
        { COMPOSIO_API_KEY: "test-key" },
    );

    assert.equal(response.status, 502);
    assert.equal(cancelled, true);
    assert.ok(chunksPulled <= 6, `expected <= 6 chunks, got ${chunksPulled}`);
});

test("DELETE /connections/:id finds, verifies, and deletes the connection", async () => {
    const requests = [];
    const worker = createWorker({
        fetchImpl: async (url, init) => {
            const parsed = new URL(url);
            requests.push({ url: parsed, init });
            if (
                parsed.pathname.endsWith("/connected_accounts") &&
                init.method !== "DELETE"
            ) {
                return Response.json({
                    items: [{ id: "ca_github" }],
                });
            }
            if (
                parsed.pathname.endsWith("/connected_accounts/ca_github") &&
                init.method === "DELETE"
            ) {
                return new Response(null, { status: 204 });
            }
            return new Response("Not found", { status: 404 });
        },
    });

    const response = await worker.fetch(
        new Request("https://composio.internal/connections/ca_github", {
            method: "DELETE",
            headers: { [MCP_USER_ID_HEADER]: "user-1" },
        }),
        { COMPOSIO_API_KEY: "test-key" },
    );

    // Regression: deleteConnection previously referenced `limits` without it
    // being in scope (ReferenceError on every DELETE /connections/:id).
    assert.equal(response.status, 204);
    const lookup = requests.find(
        (r) =>
            r.url.pathname.endsWith("/connected_accounts") &&
            r.init.method !== "DELETE",
    );
    assert.ok(lookup, "connection lookup request was made");
    assert.equal(lookup.url.searchParams.get("user_ids"), "user-1");
    assert.equal(
        lookup.url.searchParams.get("connected_account_ids"),
        "ca_github",
    );
    const del = requests.find(
        (r) =>
            r.url.pathname.endsWith("/connected_accounts/ca_github") &&
            r.init.method === "DELETE",
    );
    assert.ok(del, "connection delete request was made");
});

test("DELETE /connections/:id returns 404 when the account is not owned", async () => {
    const worker = createWorker({
        fetchImpl: async () =>
            Response.json({ items: [{ id: "ca_other" }] }),
    });

    const response = await worker.fetch(
        new Request("https://composio.internal/connections/ca_github", {
            method: "DELETE",
            headers: { [MCP_USER_ID_HEADER]: "user-1" },
        }),
        { COMPOSIO_API_KEY: "test-key" },
    );

    assert.equal(response.status, 404);
});
