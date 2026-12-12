// Account URL builder path-validation test (offline; no network, $0 spend).
//
// Covers: deploySite / deleteSite / revokeKey dot-segment traversal in
// packages/sdk/src/client.ts (authenticated request forgery class, same
// family as issues 138 and 228).
//
// Run against an esbuild bundle of packages/sdk/src/client.ts:
//
//   cd <repo root>
//   esbuild packages/sdk/src/client.ts --bundle --format=esm --platform=node \
//     --alias:eventsource-parser=./packages/sdk/test/stubs/eventsource-parser.mjs \
//     --outfile=/tmp/sdkclient.mjs
//   node packages/sdk/test/account-path-validation.test.mjs /tmp/sdkclient.mjs
//
// Modes:
//   (default)  assertion suite. Invalid/dot-segment names must throw
//              PollinationsError { code: "INVALID_INPUT", status: 400 }
//              BEFORE any fetch (fetch stub call count stays 0); valid
//              names keep producing exactly /account/sites/<name> etc.
//   --evidence record-only: for each malicious input, print the request the
//              unguarded code would issue (raw URL, WHATWG-normalized
//              pathname, method, Authorization header) or the thrown
//              validation error. Always exits 0.
//
// Assertion mode fails on the pristine (unpatched) client — that is the RED
// run; it passes on the patched client — that is the GREEN run.

import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const bundlePath = process.argv[2];
if (!bundlePath) {
    console.error("usage: node account-path-validation.test.mjs <bundled-client.mjs> [--evidence]");
    process.exit(2);
}
const evidenceMode = process.argv.includes("--evidence");

const BASE_URL = "https://example.test";
const API_KEY = "sk_test_123";
const FILES = [{ file: "index.html", data: "<h1>Hi</h1>" }];

// --- fetch stub: records calls, returns a fake 200 ---------------------------

const calls = [];

async function fetchStub(input, init) {
    const url = String(input);
    calls.push({ url, init });
    return new Response(JSON.stringify({ name: "ok", ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
    });
}
globalThis.fetch = fetchStub;

const { Pollinations } = await import(pathToFileURL(bundlePath).href);

function newClient() {
    calls.length = 0;
    return new Pollinations({ apiKey: API_KEY, baseUrl: BASE_URL });
}

function methodOf(init) {
    return init?.method ?? "GET";
}

function authorizationOf(init) {
    return init?.headers?.Authorization ?? init?.headers?.authorization ?? null;
}

function whatwgPathname(url) {
    // The same normalization a real fetch applies when parsing the URL string.
    return new URL(url).pathname;
}

// --- invalid inputs: must be rejected before any fetch -----------------------

const invalidCalls = [
    { label: 'deploySite("..")', run: (c) => c.deploySite("..", FILES) },
    { label: 'deploySite(".")', run: (c) => c.deploySite(".", FILES) },
    { label: 'deploySite("my--app")', run: (c) => c.deploySite("my--app", FILES) },
    { label: 'deploySite("My-App")', run: (c) => c.deploySite("My-App", FILES) },
    { label: 'deploySite("ab")', run: (c) => c.deploySite("ab", FILES) },
    { label: 'deploySite("my_app")', run: (c) => c.deploySite("my_app", FILES) },
    { label: 'deploySite("my.app")', run: (c) => c.deploySite("my.app", FILES) },
    { label: 'deleteSite("..")', run: (c) => c.deleteSite("..") },
    { label: 'deleteSite(".")', run: (c) => c.deleteSite(".") },
    { label: 'deleteSite("")', run: (c) => c.deleteSite("") },
    { label: 'deleteSite("../")', run: (c) => c.deleteSite("../") },
    { label: 'revokeKey("..")', run: (c) => c.revokeKey("..") },
    { label: 'revokeKey(".")', run: (c) => c.revokeKey(".") },
    { label: 'revokeKey("a/../b")', run: (c) => c.revokeKey("a/../b") },
    { label: 'revokeKey("key.abc")', run: (c) => c.revokeKey("key.abc") },
    { label: 'revokeKey("")', run: (c) => c.revokeKey("") },
];

// --- evidence mode -----------------------------------------------------------

if (evidenceMode) {
    console.log(`# evidence mode — bundle: ${bundlePath}\n`);
    for (const { label, run } of invalidCalls) {
        const client = newClient();
        let outcome;
        try {
            await run(client);
            outcome = "resolved";
        } catch (err) {
            outcome = `threw ${err?.constructor?.name} {code=${err?.code}, status=${err?.status}}`;
        }
        if (calls.length > 0) {
            const { url, init } = calls[0];
            console.log(`[${label}] ${outcome}; issued ${methodOf(init)} ${url}`);
            console.log(`    WHATWG-normalized pathname: ${whatwgPathname(url)}`);
            console.log(`    Authorization: ${authorizationOf(init)}`);
        } else {
            console.log(`[${label}] ${outcome}; no fetch issued (call count: 0)`);
        }
    }
    process.exit(0);
}

// --- assertion mode -----------------------------------------------------------

let passed = 0;
let failed = 0;

async function check(label, fn) {
    try {
        await fn();
        passed++;
        console.log(`ok    ${label}`);
    } catch (err) {
        failed++;
        console.log(`FAIL  ${label}\n      ${err?.message?.split("\n").join("\n      ")}`);
    }
}

for (const { label, run } of invalidCalls) {
    await check(`invalid ${label} rejects with INVALID_INPUT 400 before any fetch`, async () => {
        const client = newClient();
        await assert.rejects(
            () => run(client),
            (err) => err?.code === "INVALID_INPUT" && err?.status === 400,
        );
        assert.equal(calls.length, 0, `fetch was called ${calls.length} time(s): ${calls.map((c) => c.url).join(", ")}`);
    });
}

await check('deploySite("my-app") still PUTs exactly /account/sites/my-app with the bearer key', async () => {
    const client = newClient();
    await client.deploySite("my-app", FILES);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${BASE_URL}/account/sites/my-app`);
    assert.equal(methodOf(calls[0].init), "PUT");
    assert.equal(authorizationOf(calls[0].init), `Bearer ${API_KEY}`);
    assert.equal(whatwgPathname(calls[0].url), "/account/sites/my-app");
});

await check('deploySite("a1b") (3-char name) still PUTs exactly /account/sites/a1b', async () => {
    const client = newClient();
    await client.deploySite("a1b", FILES);
    assert.equal(calls[0].url, `${BASE_URL}/account/sites/a1b`);
});

await check('deleteSite("my-app") still DELETEs exactly /account/sites/my-app', async () => {
    const client = newClient();
    await client.deleteSite("my-app");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${BASE_URL}/account/sites/my-app`);
    assert.equal(methodOf(calls[0].init), "DELETE");
    assert.equal(authorizationOf(calls[0].init), `Bearer ${API_KEY}`);
});

await check('revokeKey("key_abc") still DELETEs exactly /account/keys/key_abc', async () => {
    const client = newClient();
    await client.revokeKey("key_abc");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${BASE_URL}/account/keys/key_abc`);
    assert.equal(methodOf(calls[0].init), "DELETE");
    assert.equal(authorizationOf(calls[0].init), `Bearer ${API_KEY}`);
});

await check('revokeKey("k3y-Xyz_901") (dashes/underscores) still DELETEs exactly /account/keys/k3y-Xyz_901', async () => {
    const client = newClient();
    await client.revokeKey("k3y-Xyz_901");
    assert.equal(calls[0].url, `${BASE_URL}/account/keys/k3y-Xyz_901`);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
