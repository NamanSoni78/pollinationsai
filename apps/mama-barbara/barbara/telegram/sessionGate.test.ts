// Run with: node --test sessionGate.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import {
    senderRole,
    canInjectSession,
    TMUX_INJECT_ROLES,
} from "./sessionGate.ts";

const OWNER = "42";
const ALLOWED = "100";
const MEMBER = "666";
const ownerIds = new Set([OWNER]);
const allowFrom = [ALLOWED];

test("senderRole classifies owner / allowed / group member", () => {
    assert.equal(senderRole({ senderId: OWNER, ownerIds, allowFrom }), "owner");
    assert.equal(
        senderRole({ senderId: ALLOWED, ownerIds, allowFrom }),
        "allowed",
    );
    assert.equal(
        senderRole({ senderId: MEMBER, ownerIds, allowFrom }),
        "group member",
    );
});

test("owner and allowed senders may inject into the privileged session", () => {
    assert.equal(
        canInjectSession({ senderId: OWNER, ownerIds, allowFrom }),
        true,
    );
    assert.equal(
        canInjectSession({ senderId: ALLOWED, ownerIds, allowFrom }),
        true,
    );
});

test("a non-allowlisted group member must NOT reach the session input channel", () => {
    assert.equal(
        canInjectSession({ senderId: MEMBER, ownerIds, allowFrom }),
        false,
    );
    assert.equal(TMUX_INJECT_ROLES.has("group member"), false);
});

test("empty access configuration denies injection (fail closed)", () => {
    assert.equal(
        canInjectSession({
            senderId: MEMBER,
            ownerIds: new Set(),
            allowFrom: [],
        }),
        false,
    );
    assert.equal(
        canInjectSession({
            senderId: "1",
            ownerIds: new Set(),
            allowFrom: [],
        }),
        false,
    );
});
