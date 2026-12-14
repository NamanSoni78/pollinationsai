import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * Privileged workflows accept workflow_dispatch, and a dispatch names any
 * branch ref — so an untrusted branch would run its own code with the job's
 * secrets or publish rights (the #22231 fix guarded ten such workflows;
 * these five were missed). Each must keep its dispatch path on main:
 * scheduled runs always use the default branch and stay unaffected.
 */
const WORKFLOWS = [
    {
        file: "build-klein-runpod-image.yml",
        why: "publishes flux-klein-runpod:latest to GHCR, which RunPod GPU nodes pull",
    },
    {
        file: "evals-run-weekly.yml",
        why: "decrypts the evals secrets and runs branch code with a spend key",
    },
    {
        file: "data-sync-search-console-tinybird.yml",
        why: "exchanges OIDC for Google access and reads the Tinybird sync token",
    },
    {
        file: "repo-update-readme.yml",
        why: "mints a write-capable app token and opens an auto-merged PR",
    },
    {
        file: "data-snapshot-github-stars.yml",
        why: "carries contents: write",
    },
];

const GUARD =
    "github.event_name != 'workflow_dispatch' || github.ref == 'refs/heads/main'";

const workflowDir = new URL(
    "../../../../.github/workflows/",
    import.meta.url,
);

test("privileged dispatch workflows only dispatch on main", () => {
    for (const { file, why } of WORKFLOWS) {
        const source = readFileSync(new URL(file, workflowDir), "utf8");
        assert.ok(
            source.includes("workflow_dispatch:"),
            `${file}: expected a workflow_dispatch trigger to guard`,
        );
        assert.ok(
            source.includes(GUARD),
            `${file}: the dispatch trigger is not guarded — ${why}; every job reachable from workflow_dispatch needs "if: ${GUARD}"`,
        );
    }
});
