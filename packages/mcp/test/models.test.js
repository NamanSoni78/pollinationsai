import assert from "node:assert/strict";
import test from "node:test";
import { validateTextModel, validateVideoModel } from "../src/utils/models.js";

const CONTEXT = { http: { authInfo: { token: "sk_test" } } };
const PAID_VIDEO = {
    name: "prunaai/p-video",
    aliases: ["p-video"],
    paid_only: true,
};

// Gen hides paid-only models from the keyed list of a quest-only key.
function mockRegistry(t) {
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
    });
    globalThis.fetch = async (_input, init = {}) =>
        Response.json(init.headers?.Authorization ? [] : [PAID_VIDEO]);
}

test("a model missing from the key's list but public is left for Gen to judge", async (t) => {
    mockRegistry(t);

    const result = await validateVideoModel("p-video", CONTEXT);

    assert.equal(result.valid, true);
    assert.equal(result.model.name, "prunaai/p-video");
});

test("a model missing from both lists is still unknown", async (t) => {
    mockRegistry(t);

    const result = await validateVideoModel("no-such-video-model", CONTEXT);

    assert.equal(result.valid, false);
    assert.equal(result.error, 'Unknown video model "no-such-video-model".');
});

test("a comma-separated model list is checked name by name", async (t) => {
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
    });
    globalThis.fetch = async () =>
        Response.json([
            { name: "openai/gpt-5.4-nano", aliases: ["openai"] },
            { name: "deepseek/deepseek-v4.1-flash" },
        ]);

    const list = await validateTextModel(
        "openai, deepseek/deepseek-v4.1-flash",
        CONTEXT,
    );
    assert.equal(list.valid, true);
    assert.equal(list.model.name, "openai/gpt-5.4-nano");

    const trailing = await validateTextModel("openai,", CONTEXT);
    assert.equal(trailing.valid, true);

    const typo = await validateTextModel("openai,deepsek", CONTEXT);
    assert.equal(typo.valid, false);
    assert.equal(typo.error, 'Unknown text model "deepsek".');
});

test("a comma-separated model list may name at most 16 models", async (t) => {
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
    });
    globalThis.fetch = async () =>
        Response.json([{ name: "openai/gpt-5.4-nano", aliases: ["openai"] }]);

    // A legal fallback list of 16 names still resolves.
    const sixteen = await validateTextModel(
        Array.from({ length: 16 }, () => "openai").join(","),
        CONTEXT,
    );
    assert.equal(sixteen.valid, true);
    assert.equal(sixteen.model.name, "openai/gpt-5.4-nano");

    // The 17th name is rejected before any per-name registry scan, so a
    // multi-megabyte `model` string cannot spend seconds of CPU in the scans.
    const hostile = await validateTextModel(
        `${"openai,".repeat(1_000_000)}openai`,
        CONTEXT,
    );
    assert.equal(hostile.valid, false);
    assert.equal(
        hostile.error,
        "A comma-separated model list may name at most 16 models.",
    );
    // The empty trailing name still counts as 16, not 17.
    const trailing = await validateTextModel(
        Array.from({ length: 16 }, () => "openai").join(",") + ",",
        CONTEXT,
    );
    assert.equal(trailing.valid, true);
});
