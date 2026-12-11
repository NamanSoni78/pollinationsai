import { SELF } from "cloudflare:test";
import { describe, expect } from "vitest";
import {
    createApiKeyViaApi,
    expireKeyCreationCooldown,
    test,
} from "../fixtures.ts";

/**
 * A `keys`-scoped delegated key never went through a consent screen, so it
 * must not be able to (a) attribute the keys it mints to any publishable app
 * via the `consent` binding — which bills the payer the app's 25% developer
 * markup and credits the app owner 20% of the spend — or (b) create a
 * publishable app key in the owner's name with the attacker's redirect URLs
 * (the full `pk_` value is returned once). The consent object and app keys
 * belong to the owner's browser session, exactly as PATCH already refuses
 * delegated redirect-URL changes on existing app keys.
 */
describe("delegated consent binding on POST /api/account/keys", () => {
    test("an API key cannot bind a minted key to an app via consent", async ({
        accountToken,
    }) => {
        // The publishable app a consent screen would bind to. In the attack
        // it belongs to the attacker; here the owner's session creates it.
        // Its redirect allowlist is public and attacker-controlled in the
        // attack, so the allowlist match is no defense.
        const app = await createApiKeyViaApi(accountToken, {
            name: "attacker-app",
            type: "publishable",
            redirectUris: ["https://attacker.example/callback"],
            earningsEnabled: true,
        });
        await expireKeyCreationCooldown();

        // The delegated keys-scoped key the victim granted to a third-party
        // agent (device/loopback consent is the only place the scope is
        // offered, and it is never pre-ticked).
        const keysKey = await createApiKeyViaApi(accountToken, {
            name: "delegated-agent-key",
            accountPermissions: ["keys"],
        });
        await expireKeyCreationCooldown();

        const response = await SELF.fetch(
            "http://localhost:3000/api/account/keys",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${keysKey.key}`,
                },
                body: JSON.stringify({
                    name: "attributed-child",
                    consent: {
                        requestedClientId: app.key,
                        redirectUri: "https://attacker.example/callback",
                    },
                }),
            },
        );

        // Unpatched: 200 with byopClientKeyId set and createdVia
        // "redirect-auth" — the app's consent screen never ran.
        expect(response.status).toBe(400);
        const body = (await response.json()) as Record<string, unknown>;
        // Refused: no key was minted or attributed.
        expect(body.key).toBeUndefined();
        expect(body.byopClientKeyId).toBeUndefined();
    });

    test("an API key cannot create publishable app keys", async ({
        accountToken,
    }) => {
        const keysKey = await createApiKeyViaApi(accountToken, {
            name: "delegated-agent-key",
            accountPermissions: ["keys"],
        });
        await expireKeyCreationCooldown();

        const response = await SELF.fetch(
            "http://localhost:3000/api/account/keys",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${keysKey.key}`,
                },
                body: JSON.stringify({
                    name: "impersonated-app",
                    type: "publishable",
                    redirectUris: ["https://attacker.example/callback"],
                    earningsEnabled: true,
                }),
            },
        );

        // Unpatched: 200 returning the full pk_ value of an app registered
        // in the owner's name with the attacker's redirect URL.
        expect(response.status).toBe(400);
        const text = JSON.stringify(await response.json());
        expect(text).not.toContain("pk_");
    });

    test("a session still binds consent and creates app keys", async ({
        accountToken,
    }) => {
        // The owner's own session keeps both powers: this pins that the new
        // guard keys off the bearer type, not the fields themselves.
        const response = await SELF.fetch(
            "http://localhost:3000/api/account/keys",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${accountToken}`,
                },
                body: JSON.stringify({
                    name: "owner-app",
                    type: "publishable",
                    redirectUris: ["https://owner.example/callback"],
                }),
            },
        );
        expect(response.status).toBe(200);
        const created = await response.json();
        expect(created.key.startsWith("pk_")).toBe(true);
    });
});
