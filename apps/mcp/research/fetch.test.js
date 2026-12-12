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
    const text = await fetchText("https://en.wikipedia.org/v1/data");
    assert.equal(text, '{"ok":true}');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].redirect, "manual");
    assert.equal(calls[1].url, "https://en.wikipedia.org/v2/data");
});

test("fetchText blocks cross-origin, HTTP downgrade, IP, and credentialed redirects", async (t) => {
    for (const loc of [
        "https://evil.example/steal",
        "http://en.wikipedia.org/downgrade",
        "http://169.254.169.254/latest/meta-data/",
        "https://user:pass@en.wikipedia.org/cred",
    ]) {
        t.mock.method(globalThis, "fetch", async () =>
            new Response(null, { status: 302, headers: { location: loc } }),
        );
        await assert.rejects(
            () => fetchText("https://en.wikipedia.org/api"),
            /disallowed location/,
        );
    }
});

test("fetchText blocks redirect loops beyond 3 hops", async (t) => {
    let count = 0;
    t.mock.method(globalThis, "fetch", async () => {
        count++;
        return new Response(null, {
            status: 302,
            headers: { location: `/hop/${count}` },
        });
    });
    await assert.rejects(
        () => fetchText("https://en.wikipedia.org/start"),
        /exceeded maximum redirects/,
    );
    assert.equal(count, 4);
});
