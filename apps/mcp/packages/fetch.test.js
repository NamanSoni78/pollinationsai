import assert from "node:assert/strict";
import test from "node:test";
import { fetchText } from "./fetch.js";

test("fetchText follows same-origin HTTPS redirect within hop cap", async (t) => {
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
        calls.push({ url, redirect: init.redirect });
        if (calls.length === 1) {
            return new Response(null, {
                status: 302,
                headers: { location: "/v2/data" },
            });
        }
        return new Response('{"ok":true}', { status: 200 });
    });
    const text = await fetchText("https://registry.npmjs.org/v1/data");
    assert.equal(text, '{"ok":true}');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].redirect, "manual");
    assert.equal(calls[1].url, "https://registry.npmjs.org/v2/data");
});

test("fetchText blocks cross-origin, HTTP downgrade, IP, and credentialed redirects", async (t) => {
    for (const loc of [
        "https://evil.example/steal",
        "http://registry.npmjs.org/downgrade",
        "http://169.254.169.254/latest/meta-data/",
        "https://user:pass@registry.npmjs.org/cred",
    ]) {
        t.mock.method(globalThis, "fetch", async () =>
            new Response(null, { status: 302, headers: { location: loc } }),
        );
        await assert.rejects(
            () => fetchText("https://registry.npmjs.org/pkg"),
            /disallowed location/,
        );
    }
});

test("fetchText blocks redirect loops beyond 3 hops and POST redirects", async (t) => {
    let count = 0;
    t.mock.method(globalThis, "fetch", async () => {
        count++;
        return new Response(null, {
            status: 302,
            headers: { location: `/hop/${count}` },
        });
    });
    await assert.rejects(
        () => fetchText("https://registry.npmjs.org/start"),
        /exceeded maximum redirects/,
    );
    assert.equal(count, 4);

    t.mock.method(globalThis, "fetch", async () =>
        new Response(null, {
            status: 307,
            headers: { location: "https://api.osv.dev/v1/query2" },
        }),
    );
    await assert.rejects(
        () => fetchText("https://api.osv.dev/v1/query", { version: "1.0.0" }),
        /POST request/,
    );
});
