import { env, SELF } from "cloudflare:test";
import { createHmac } from "node:crypto";
import * as schema from "@shared/db/better-auth.ts";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { expect } from "vitest";
import { checkQuestsForUser } from "../src/services/quest-checker.ts";
import * as referrals from "../src/services/quests/groups/referrals.ts";
import * as questIndex from "../src/services/quests/index.ts";
import type { QuestGroup } from "../src/services/quests/types.ts";
import { recordStripeRefundTotal } from "../src/utils/stripe-refund-totals.ts";
import { test } from "./fixtures.ts";

const stripeWebhookUrl = "http://localhost:3000/api/webhooks/stripe";
const REFERRALS_GROUP: QuestGroup = { id: "referrals", ...referrals };
const TOP_UP_QUEST_ID = "top_up_since_launch";
const TOP_UP_100_QUEST_ID = "top_up_100_since_launch";

const QUEST_REWARDS_LAUNCH_CUTOFF_MILLIS = Date.parse(
    "2026-06-21T00:00:00.000Z",
);

async function getOnlyUser() {
    const db = drizzle(env.DB, { schema });
    const [user] = await db
        .select({ id: schema.user.id, githubId: schema.user.githubId })
        .from(schema.user)
        .limit(1);
    if (!user) throw new Error("Expected seeded test user");
    return user;
}

async function insertUser({
    id,
    referredBy,
}: {
    id: string;
    referredBy?: string;
}) {
    const db = drizzle(env.DB, { schema });
    const now = new Date();
    await db.insert(schema.user).values({
        id,
        name: id,
        email: `${id}@example.com`,
        githubId: null,
        referredBy: referredBy ?? null,
        createdAt: now,
        updatedAt: now,
    });
}

async function insertCredit({
    userId,
    sessionId,
    pollen,
    createdAtMillis = Date.now(),
}: {
    userId: string;
    sessionId: string;
    pollen: number;
    createdAtMillis?: number;
}) {
    const db = drizzle(env.DB, { schema });
    await db.insert(schema.stripeCheckoutCredits).values({
        sessionId,
        eventId: `evt_${sessionId}`,
        eventType: "checkout.session.completed",
        userId,
        pollenCredited: pollen,
        createdAt: new Date(createdAtMillis),
    });
}

async function questRewardIds(userId: string, questId: string) {
    const db = drizzle(env.DB, { schema });
    return db
        .select({ id: schema.rewards.id })
        .from(schema.rewards)
        .where(
            and(
                eq(schema.rewards.userId, userId),
                eq(schema.rewards.questId, questId),
            ),
        );
}

function signStripeWebhookPayload(payload: string): string {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac("sha256", env.STRIPE_WEBHOOK_SECRET)
        .update(`${timestamp}.${payload}`, "utf8")
        .digest("hex");
    return `t=${timestamp},v1=${signature}`;
}

function refundEvent({
    eventId,
    refundId,
    amountCents,
    paymentIntentId,
    metadata = {},
}: {
    eventId: string;
    refundId: string;
    amountCents: number;
    paymentIntentId: string | null;
    metadata?: Record<string, string>;
}) {
    return {
        id: eventId,
        object: "event",
        type: "refund.created",
        api_version: "2024-06-20",
        livemode: false,
        created: Math.floor(Date.now() / 1000),
        data: {
            object: {
                id: refundId,
                object: "refund",
                amount: amountCents,
                currency: "usd",
                status: "succeeded",
                payment_intent: paymentIntentId,
                metadata,
            },
        },
    };
}

async function postSignedStripeWebhook(
    payloadObject: Record<string, unknown>,
): Promise<Response> {
    const payload = JSON.stringify(payloadObject);
    return SELF.fetch(stripeWebhookUrl, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "stripe-signature": signStripeWebhookPayload(payload),
        },
        body: payload,
    });
}

/** Seeds the mock Stripe with the pack checkout session a refund resolves to. */
function seedMockCheckoutSession({
    sessionId,
    paymentIntentId,
    userId,
    amountTotalCents,
}: {
    sessionId: string;
    paymentIntentId: string;
    userId: string;
    amountTotalCents: number;
}) {
    return {
        id: sessionId,
        object: "checkout.session",
        mode: "payment",
        customer: null,
        url: null,
        status: "complete",
        payment_status: "paid",
        payment_intent: paymentIntentId,
        amount_total: amountTotalCents,
        metadata: { userId },
    };
}

test("a fully refunded pack purchase stops paying the referrer", async ({ sessionToken: _sessionToken, mocks }) => {
    await mocks.enable("stripe", "tinybird");
    const referrer = await getOnlyUser();
    await insertUser({ id: "refund-buyer", referredBy: referrer.id });
    await insertCredit({
        userId: "refund-buyer",
        sessionId: "cs_refund_full",
        pollen: 5,
    });
    mocks.stripe.state.checkoutSessions.push(
        seedMockCheckoutSession({
            sessionId: "cs_refund_full",
            paymentIntentId: "pi_refund_full",
            userId: "refund-buyer",
            amountTotalCents: 548,
        }),
    );

    const response = await postSignedStripeWebhook(
        refundEvent({
            eventId: "evt_refund_full",
            refundId: "re_full",
            amountCents: 548,
            paymentIntentId: "pi_refund_full",
        }),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ received: true });

    await checkQuestsForUser(env, referrer.id, [REFERRALS_GROUP]);
    expect(await questRewardIds(referrer.id, "invite_friends")).toEqual([]);
});

test("without the refund the same purchase still pays the referrer", async ({ sessionToken: _sessionToken }) => {
    const referrer = await getOnlyUser();
    await insertUser({ id: "paid-buyer", referredBy: referrer.id });
    await insertCredit({
        userId: "paid-buyer",
        sessionId: "cs_paid_buyer",
        pollen: 5,
    });

    await checkQuestsForUser(env, referrer.id, [REFERRALS_GROUP]);
    expect(await questRewardIds(referrer.id, "invite_friends")).toHaveLength(
        1,
    );
});

test("refund netting scales to the pack credit, excluding the service fee", async ({ sessionToken: _sessionToken }) => {
    const referrer = await getOnlyUser();
    await insertUser({ id: "partial-buyer", referredBy: referrer.id });
    await insertCredit({
        userId: "partial-buyer",
        sessionId: "cs_refund_partial",
        pollen: 5,
    });

    // Half the session total ($2.74 of $5.48) refunds; the pack credit is $5,
    // so the netted share is 5 * 274 / 548 = 2.5 — leaving net bought 2.5,
    // still above the > 2 referral threshold.
    await recordStripeRefundTotal(drizzle(env.DB, { schema }), {
        refundId: "re_partial",
        userId: "partial-buyer",
        sessionId: "cs_refund_partial",
        refundAmountCents: 274,
        sessionTotalCents: 548,
    });

    const db = drizzle(env.DB, { schema });
    const [row] = await db
        .select()
        .from(schema.stripeRefundTotals)
        .where(eq(schema.stripeRefundTotals.refundId, "re_partial"));
    expect(row?.amountUsd).toBeCloseTo(2.5, 5);

    await checkQuestsForUser(env, referrer.id, [REFERRALS_GROUP]);
    expect(await questRewardIds(referrer.id, "invite_friends")).toHaveLength(
        1,
    );
});

test("stacked partial refunds clamp at the credited pollen", async ({ sessionToken: _sessionToken }) => {
    const referrer = await getOnlyUser();
    await insertUser({ id: "stacked-buyer", referredBy: referrer.id });
    await insertCredit({
        userId: "stacked-buyer",
        sessionId: "cs_refund_stacked",
        pollen: 5,
    });

    const db = drizzle(env.DB, { schema });
    for (const [refundId, cents] of [
        ["re_stacked_1", 300],
        ["re_stacked_2", 300],
    ] as const) {
        await recordStripeRefundTotal(db, {
            refundId,
            userId: "stacked-buyer",
            sessionId: "cs_refund_stacked",
            refundAmountCents: cents,
            sessionTotalCents: 548,
        });
    }

    const rows = await db
        .select({ amountUsd: schema.stripeRefundTotals.amountUsd })
        .from(schema.stripeRefundTotals);
    const refunded = rows.reduce((sum, row) => sum + row.amountUsd, 0);
    // Two ~$2.74 partials of a $5 credit clamp to the credited $5.
    expect(refunded).toBeCloseTo(5, 5);

    await checkQuestsForUser(env, referrer.id, [REFERRALS_GROUP]);
    expect(await questRewardIds(referrer.id, "invite_friends")).toEqual([]);
});

test("a duplicate refund webhook delivery nets once", async ({
    sessionToken: _sessionToken,
    mocks,
}) => {
    await mocks.enable("stripe", "tinybird");
    const referrer = await getOnlyUser();
    await insertUser({ id: "dup-buyer", referredBy: referrer.id });
    await insertCredit({
        userId: "dup-buyer",
        sessionId: "cs_refund_dup",
        pollen: 5,
    });
    mocks.stripe.state.checkoutSessions.push(
        seedMockCheckoutSession({
            sessionId: "cs_refund_dup",
            paymentIntentId: "pi_refund_dup",
            userId: "dup-buyer",
            amountTotalCents: 548,
        }),
    );

    for (const eventId of ["evt_dup_1", "evt_dup_2"]) {
        const response = await postSignedStripeWebhook(
            refundEvent({
                eventId,
                refundId: "re_dup",
                amountCents: 548,
                paymentIntentId: "pi_refund_dup",
            }),
        );
        expect(response.status).toBe(200);
    }

    const db = drizzle(env.DB, { schema });
    const rows = await db
        .select()
        .from(schema.stripeRefundTotals)
        .where(eq(schema.stripeRefundTotals.refundId, "re_dup"));
    expect(rows).toHaveLength(1);

    await checkQuestsForUser(env, referrer.id, [REFERRALS_GROUP]);
    expect(await questRewardIds(referrer.id, "invite_friends")).toEqual([]);
});

test("a refund without a session nets its raw USD by metadata", async ({ sessionToken: _sessionToken, mocks }) => {
    await mocks.enable("stripe", "tinybird");
    const referrer = await getOnlyUser();
    await insertUser({ id: "meta-buyer", referredBy: referrer.id });
    await insertCredit({
        userId: "meta-buyer",
        sessionId: "cs_refund_meta",
        pollen: 5,
    });

    const response = await postSignedStripeWebhook(
        refundEvent({
            eventId: "evt_refund_meta",
            refundId: "re_meta",
            amountCents: 500,
            paymentIntentId: null,
            metadata: { userId: "meta-buyer" },
        }),
    );
    expect(response.status).toBe(200);

    await checkQuestsForUser(env, referrer.id, [REFERRALS_GROUP]);
    expect(await questRewardIds(referrer.id, "invite_friends")).toEqual([]);
});

test("top-up quests stop paying a fully refunded purchase", async ({ sessionToken: _sessionToken, mocks }) => {
    await mocks.enable("stripe", "tinybird");
    const user = await getOnlyUser();
    await insertCredit({
        userId: user.id,
        sessionId: "cs_topup_refund",
        pollen: 5,
    });
    mocks.stripe.state.checkoutSessions.push(
        seedMockCheckoutSession({
            sessionId: "cs_topup_refund",
            paymentIntentId: "pi_topup_refund",
            userId: user.id,
            amountTotalCents: 548,
        }),
    );

    const response = await postSignedStripeWebhook(
        refundEvent({
            eventId: "evt_topup_refund",
            refundId: "re_topup",
            amountCents: 548,
            paymentIntentId: "pi_topup_refund",
        }),
    );
    expect(response.status).toBe(200);

    await checkQuestsForUser(env, user.id, [
        questIndex.ACCOUNT_SETUP_QUEST_GROUP,
    ]);
    expect(await questRewardIds(user.id, TOP_UP_QUEST_ID)).toEqual([]);
});

test("top-up quests still pay a net-positive purchase", async ({ sessionToken: _sessionToken }) => {
    const user = await getOnlyUser();
    await insertCredit({
        userId: user.id,
        sessionId: "cs_topup_kept",
        pollen: 5,
    });

    await checkQuestsForUser(env, user.id, [
        questIndex.ACCOUNT_SETUP_QUEST_GROUP,
    ]);
    expect(await questRewardIds(user.id, TOP_UP_QUEST_ID)).toHaveLength(1);
});

test("the $100 top-up quest nets out a refunded $100 purchase", async ({ sessionToken: _sessionToken, mocks }) => {
    await mocks.enable("stripe", "tinybird");
    const user = await getOnlyUser();
    await insertCredit({
        userId: user.id,
        sessionId: "cs_topup_100_refund",
        pollen: 100,
    });
    mocks.stripe.state.checkoutSessions.push(
        seedMockCheckoutSession({
            sessionId: "cs_topup_100_refund",
            paymentIntentId: "pi_topup_100_refund",
            userId: user.id,
            amountTotalCents: 10430,
        }),
    );

    const response = await postSignedStripeWebhook(
        refundEvent({
            eventId: "evt_topup_100_refund",
            refundId: "re_topup_100",
            amountCents: 10430,
            paymentIntentId: "pi_topup_100_refund",
        }),
    );
    expect(response.status).toBe(200);

    await checkQuestsForUser(env, user.id, [
        questIndex.ACCOUNT_SETUP_QUEST_GROUP,
    ]);
    expect(await questRewardIds(user.id, TOP_UP_100_QUEST_ID)).toEqual([]);
});

test("a pre-launch refund does not eat the post-launch top-up sum", async ({ sessionToken: _sessionToken }) => {
    const user = await getOnlyUser();
    await insertCredit({
        userId: user.id,
        sessionId: "cs_pre_launch_refund",
        pollen: 5,
        createdAtMillis: QUEST_REWARDS_LAUNCH_CUTOFF_MILLIS - 86_400_000,
    });
    const db = drizzle(env.DB, { schema });
    // A refund recorded before the quest-rewards launch cutoff must not be
    // subtracted from the launch-scoped top-up sums.
    await db.insert(schema.stripeRefundTotals).values({
        refundId: "re_pre_launch",
        userId: user.id,
        sessionId: "cs_pre_launch_refund",
        amountUsd: 5,
        createdAt: new Date(QUEST_REWARDS_LAUNCH_CUTOFF_MILLIS - 3_600_000),
    });

    await checkQuestsForUser(env, user.id, [
        questIndex.ACCOUNT_SETUP_QUEST_GROUP,
    ]);
    // The refunded pre-launch credit never counted for the launch-era quests
    // (it is before the cutoff), and its refund must not leak into the
    // post-launch sum either: the $5 net below would wrongly disqualify a
    // later real top-up, so assert with a fresh post-launch purchase.
    await insertCredit({
        userId: user.id,
        sessionId: "cs_post_launch_kept",
        pollen: 5,
    });
    await checkQuestsForUser(env, user.id, [
        questIndex.ACCOUNT_SETUP_QUEST_GROUP,
    ]);
    expect(await questRewardIds(user.id, TOP_UP_QUEST_ID)).toHaveLength(1);
});
