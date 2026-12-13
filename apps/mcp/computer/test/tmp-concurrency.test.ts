import assert from "node:assert/strict";
import test from "node:test";
import { run } from "../src/server.ts";

test("does not wipe /tmp while an overlapping sibling tool call is still active on the same workspace", async () => {
    const rmCalls: string[] = [];
    let releaseCallA!: () => void;
    const callAGate = new Promise<void>((resolve) => {
        releaseCallA = resolve;
    });

    const workspace = {
        fs: {
            mkdir: async () => undefined,
            rm: async (path: string) => {
                rmCalls.push(path);
            },
        },
        runtime: {
            exec: async (source: string) => ({
                kill: async () => undefined,
                result: async () => {
                    if (source === "call-a") await callAGate;
                    return { exitCode: 0, stdout: source, stderr: "" };
                },
            }),
        },
    } as never;

    const ac = new AbortController();
    const pA = run(
        workspace,
        "call-a",
        { cwd: "/workspace" },
        ac.signal,
        () => {},
    );
    const pB = run(
        workspace,
        "call-b",
        { cwd: "/workspace" },
        ac.signal,
        () => {},
    );

    await pB;
    assert.equal(
        rmCalls.length,
        0,
        "/tmp must not be wiped while call-a is still active",
    );

    releaseCallA();
    await pA;
    assert.deepEqual(
        rmCalls,
        ["/tmp"],
        "/tmp must be wiped once all active calls finish",
    );
});
