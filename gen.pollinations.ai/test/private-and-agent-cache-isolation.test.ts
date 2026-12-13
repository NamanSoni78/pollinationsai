import assert from "node:assert/strict";
import { test } from "vitest";
import { Hono } from "hono";
import { imageCache } from "../src/middleware/media-cache.ts";
import { textCache } from "../src/middleware/text-cache.ts";

function makeLog() {
    const logger = {
        debug() {},
        info() {},
        warn() {},
        error() {},
        getChild() {
            return logger;
        },
    };
    return logger;
}

function makeTextBucket() {
    const store = new Map<
        string,
        { body: string; httpMetadata?: unknown; customMetadata?: unknown }
    >();
    let puts = 0;
    return {
        store,
        get puts() {
            return puts;
        },
        async get(key: string) {
            const entry = store.get(key);
            if (!entry) return null;
            return {
                body: new Response(entry.body).body,
                httpMetadata: entry.httpMetadata,
                customMetadata: entry.customMetadata,
                writeHttpMetadata(headers: Headers) {
                    const meta = entry.httpMetadata as
                        | Record<string, string>
                        | undefined;
                    if (meta?.contentType)
                        headers.set("content-type", meta.contentType);
                },
            };
        },
        async put(
            key: string,
            value: ReadableStream | ArrayBuffer | Uint8Array | string,
            opts?: { httpMetadata?: unknown; customMetadata?: unknown },
        ) {
            puts += 1;
            const body =
                typeof value === "string"
                    ? value
                    : await new Response(value as BodyInit).text();
            store.set(key, {
                body,
                httpMetadata: opts?.httpMetadata,
                customMetadata: opts?.customMetadata,
            });
        },
    };
}

function makeMediaBinding() {
    const store = new Map<string, { body: Uint8Array; headers: Headers }>();
    return {
        store,
        async get(key: string) {
            const entry = store.get(key);
            if (!entry) return null;
            return new Response(entry.body as unknown as BodyInit, {
                status: 200,
                headers: new Headers(entry.headers),
            });
        },
        async put(
            key: string,
            body: ReadableStream | ArrayBuffer | Uint8Array,
            headers: Headers,
        ) {
            const bytes = new Uint8Array(
                await new Response(body as BodyInit).arrayBuffer(),
            );
            store.set(key, { body: bytes, headers: new Headers(headers) });
        },
        async putStream(
            key: string,
            body: ReadableStream,
            _length: number,
            headers: Headers,
        ) {
            const bytes = new Uint8Array(
                await new Response(body).arrayBuffer(),
            );
            store.set(key, { body: bytes, headers: new Headers(headers) });
        },
    };
}

function makeExecutionCtx() {
    const pending: Promise<unknown>[] = [];
    return {
        ctx: {
            waitUntil(p: Promise<unknown>) {
                pending.push(Promise.resolve(p).catch(() => undefined));
            },
            passThroughOnException() {},
        },
        async flush() {
            await Promise.all(pending);
        },
    };
}

test("agent runs emit Cache-Control: private, no-store and skip orphan R2 writes when streaming", async () => {
    const bucket = makeTextBucket();
    const exec = makeExecutionCtx();
    const app = new Hono();
    app.use("/text/*", async (c, next) => {
        c.set("requestId" as never, "req-agent-1" as never);
        c.set("log" as never, makeLog() as never);
        c.set(
            "auth" as never,
            {
                apiKey: { id: "key-alice" },
                requireModelAccess() {},
            } as never,
        );
        c.set("track" as never, { streamRequested: true } as never);
        c.set(
            "model" as never,
            {
                requested: "alice/my-agent",
                resolved: "alice/my-agent",
                definition: { name: "alice/my-agent" },
                cacheScope: "agent:alice/my-agent",
            } as never,
        );
        await next();
    });
    app.get("/text/:prompt", textCache, (c) => {
        return new Response("private agent answer", {
            status: 200,
            headers: { "content-type": "text/plain; charset=utf-8" },
        });
    });

    const res = await app.fetch(
        new Request(
            "https://gen.pollinations.ai/text/hello?model=alice/my-agent",
        ),
        { TEXT_BUCKET: bucket } as never,
        exec.ctx as never,
    );
    const body = await res.text();
    await exec.flush();

    assert.equal(body, "private agent answer");
    assert.equal(
        res.headers.get("Cache-Control"),
        "private, no-store",
        "agent runs must never emit Cache-Control: public, immutable",
    );
    assert.equal(
        bucket.puts,
        0,
        "streaming single-use agent runs must not write unreachable orphan objects to R2",
    );
});

test("private models emit Cache-Control: private, no-store and cannot be replayed after publication (textCache)", async () => {
    const bucket = makeTextBucket();
    let isPrivate = true;
    let callCount = 0;

    const app = new Hono();
    app.use("/text/*", async (c, next) => {
        c.set("requestId" as never, `req-priv-${callCount}` as never);
        c.set("log" as never, makeLog() as never);
        c.set(
            "auth" as never,
            {
                apiKey: { id: isPrivate ? "key-owner" : "key-public-user" },
                requireModelAccess() {},
            } as never,
        );
        c.set(
            "model" as never,
            {
                requested: "owner/secret-model",
                resolved: "owner/secret-model",
                definition: { name: "owner/secret-model" },
                ...(isPrivate ? { privateOwnerId: "user-owner" } : {}),
            } as never,
        );
        await next();
    });
    app.get("/text/:prompt", textCache, () => {
        callCount += 1;
        return new Response(
            isPrivate ? "PRIVATE PRE-RELEASE OUTPUT" : "PUBLIC OUTPUT",
            {
                status: 200,
                headers: { "content-type": "text/plain; charset=utf-8" },
            },
        );
    });

    // 1. Owner calls model while private
    const exec1 = makeExecutionCtx();
    const res1 = await app.fetch(
        new Request(
            "https://gen.pollinations.ai/text/secret-prompt?model=owner/secret-model",
        ),
        { TEXT_BUCKET: bucket } as never,
        exec1.ctx as never,
    );
    assert.equal(await res1.text(), "PRIVATE PRE-RELEASE OUTPUT");
    await exec1.flush();
    assert.equal(res1.headers.get("Cache-Control"), "private, no-store");

    // 2. Model is later made public; third party sends the exact same prompt
    isPrivate = false;
    const exec2 = makeExecutionCtx();
    const res2 = await app.fetch(
        new Request(
            "https://gen.pollinations.ai/text/secret-prompt?model=owner/secret-model",
        ),
        { TEXT_BUCKET: bucket } as never,
        exec2.ctx as never,
    );
    const body2 = await res2.text();
    await exec2.flush();

    assert.equal(res2.headers.get("X-Cache"), "MISS");
    assert.equal(body2, "PUBLIC OUTPUT");
});

test("private models emit Cache-Control: private, no-store and cannot be replayed after publication (imageCache)", async () => {
    const media = makeMediaBinding();
    let isPrivate = true;

    const app = new Hono();
    app.use("/image/*", async (c, next) => {
        c.set("log" as never, makeLog() as never);
        c.set(
            "auth" as never,
            {
                apiKey: { id: isPrivate ? "key-owner" : "key-public-user" },
                requireModelAccess() {},
            } as never,
        );
        c.set(
            "model" as never,
            {
                requested: "owner/secret-img",
                resolved: "owner/secret-img",
                definition: { name: "owner/secret-img" },
                ...(isPrivate ? { privateOwnerId: "user-owner" } : {}),
            } as never,
        );
        await next();
    });
    app.get("/image/:prompt", imageCache, () => {
        return new Response(
            isPrivate ? "PRIVATE_PNG_BYTES" : "PUBLIC_PNG_BYTES",
            {
                status: 200,
                headers: {
                    "content-type": "image/png",
                    "cache-control": "public, max-age=31536000, immutable",
                },
            },
        );
    });

    // 1. Owner calls image model while private
    const exec1 = makeExecutionCtx();
    const res1 = await app.fetch(
        new Request(
            "https://gen.pollinations.ai/image/secret-prompt?model=owner/secret-img",
        ),
        { MEDIA: media } as never,
        exec1.ctx as never,
    );
    assert.equal(await res1.text(), "PRIVATE_PNG_BYTES");
    await exec1.flush();
    assert.equal(res1.headers.get("Cache-Control"), "private, no-store");

    // 2. Model is later made public; third party requests the exact same prompt
    isPrivate = false;
    const exec2 = makeExecutionCtx();
    const res2 = await app.fetch(
        new Request(
            "https://gen.pollinations.ai/image/secret-prompt?model=owner/secret-img",
        ),
        { MEDIA: media } as never,
        exec2.ctx as never,
    );
    const body2 = await res2.text();
    await exec2.flush();

    assert.equal(res2.headers.get("X-Cache"), "MISS");
    assert.equal(body2, "PUBLIC_PNG_BYTES");
});
