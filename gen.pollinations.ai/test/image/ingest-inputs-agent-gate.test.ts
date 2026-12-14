import { env, SELF } from "cloudflare:test";
import { createHash } from "node:crypto";
import { signAgentRunToken } from "@shared/auth/agent-run-token.ts";
import { inputIdKey, storedInputId } from "@shared/stored-input.ts";
import { createTestApiKey } from "@shared/test/fixtures/index.ts";
import { describe, expect, it } from "vitest";

// The id the ingest path gives an input stored without an app key, mirroring
// the edits route's ingestInputs wiring (fileFields image/image[], jsonFields
// image/image_url) and the parent-identity namespace an agent run resolves to.
function ingestInputId(
    userId: string,
    contentType: string,
    bytes: Uint8Array,
): string {
    return storedInputId(
        inputIdKey(env.BETTER_AUTH_SECRET, userId, null),
        contentType,
        createHash("sha256").update(bytes).digest("hex"),
    );
}

function pngBytes(size = 4096): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(new ArrayBuffer(size));
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return bytes;
}

function multipartEdit(bytes: Uint8Array<ArrayBuffer>, auth?: string) {
    const form = new FormData();
    form.append("model", "not-a-model");
    form.append("image", new Blob([bytes], { type: "image/png" }), "in.png");
    return new Request("https://gen.pollinations.ai/v1/images/edits", {
        method: "POST",
        ...(auth && { headers: { Authorization: `Bearer ${auth}` } }),
        body: form,
    });
}

describe("ingestInputs rejects agent run tokens (issue 365)", () => {
    it("refuses an ag_ token's multipart upload before any Media ingest", async () => {
        const { id: parentApiKeyId, userId } = await createTestApiKey({
            user: { packBalance: 100 },
        });
        const agentToken = await signAgentRunToken({
            secret: env.BETTER_AUTH_SECRET,
            parentApiKeyId,
            parentRequestId: "req-ingest-agent-gate",
            agentModelId: "community/test-agent",
        });
        const bytes = pngBytes();
        const response = await SELF.fetch(multipartEdit(bytes, agentToken));
        expect(response.status).toBe(403);
        // Nothing may land in the parent's input namespace.
        expect(
            await env.MEDIA.has(ingestInputId(userId, "image/png", bytes)),
        ).toBe(false);
    });

    it("refuses an ag_ token's large JSON offload before any Media ingest", async () => {
        const { id: parentApiKeyId, userId } = await createTestApiKey({
            user: { packBalance: 100 },
        });
        const agentToken = await signAgentRunToken({
            secret: env.BETTER_AUTH_SECRET,
            parentApiKeyId,
            parentRequestId: "req-ingest-agent-gate-json",
            agentModelId: "community/test-agent",
        });
        const bytes = pngBytes(1024 * 1024 + 4096);
        const base64 = Buffer.from(bytes).toString("base64");
        const response = await SELF.fetch(
            new Request("https://gen.pollinations.ai/v1/images/generations", {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${agentToken}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    model: "not-a-model",
                    image: `data:image/png;base64,${base64}`,
                }),
            }),
        );
        expect(response.status).toBe(403);
        expect(
            await env.MEDIA.has(ingestInputId(userId, "image/png", bytes)),
        ).toBe(false);
    });

    it("keeps the secret-key upload path working", async () => {
        const { key, userId } = await createTestApiKey({
            user: { packBalance: 100 },
        });
        const bytes = pngBytes();
        const response = await SELF.fetch(multipartEdit(bytes, key));
        // The refusal below is about the invalid model, not the gate; the
        // upload itself must have reached Media.
        expect(response.status).not.toBe(403);
        expect(
            await env.MEDIA.has(ingestInputId(userId, "image/png", bytes)),
        ).toBe(true);
    });

    it("keeps refusing anonymous uploads before any Media ingest", async () => {
        const bytes = pngBytes();
        const response = await SELF.fetch(multipartEdit(bytes));
        expect(response.status).toBe(401);
        expect(
            await env.MEDIA.has(
                ingestInputId("anonymous-user", "image/png", bytes),
            ),
        ).toBe(false);
    });
});
