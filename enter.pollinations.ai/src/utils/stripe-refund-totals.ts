import { type SQL, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "@shared/db/better-auth.ts";

type RefundTotalsDb = DrizzleD1Database<typeof schema>;

export type StripeRefundTotalInput = {
    /** The Stripe refund id; redelivered webhooks no-op on it. */
    refundId: string;
    userId: string;
    /**
     * The pack checkout session the refunded PaymentIntent belongs to, when
     * one resolves. Drives the credit-share scaling and the per-session clamp.
     */
    sessionId?: string | null;
    /** The refunded amount in cents, as carried by the Stripe refund object. */
    refundAmountCents: number;
    /**
     * The checkout session's amount_total in cents (pack + service fee), so a
     * refunded service fee does not over-net the credited pollen.
     */
    sessionTotalCents?: number | null;
};

/**
 * Records one completed refund against a user's quest "bought" total.
 *
 * Refund netting exists because the quest gates (`pollenBoughtSql` for the
 * referral and census quests, the launch-scoped sums for the top-up quests)
 * decide who "topped up" from the credit ledger — and money that Stripe
 * returned to the buyer must stop counting, or a refunded purchase keeps
 * minting top-up and referral quest Pollen forever.
 *
 * Idempotent by refund id (Stripe redelivers events). When the refund maps to
 * a pack checkout, the recorded amount is the credited pollen's share of the
 * refunded cents, clamped so stacked partial refunds can never subtract more
 * than the session credited.
 */
export async function recordStripeRefundTotal(
    db: RefundTotalsDb,
    input: StripeRefundTotalInput,
): Promise<void> {
    if (!input.refundId || !input.userId || !(input.refundAmountCents > 0)) {
        return;
    }

    let amountUsd = input.refundAmountCents / 100;

    if (input.sessionId) {
        const [credit] = await db
            .select({
                pollenCredited:
                    schema.stripeCheckoutCredits.pollenCredited,
            })
            .from(schema.stripeCheckoutCredits)
            .where(eq(schema.stripeCheckoutCredits.sessionId, input.sessionId))
            .limit(1);

        const credited = credit?.pollenCredited;
        if (credited != null && input.sessionTotalCents &&
            input.sessionTotalCents > 0) {
            // Scale the refund to the pack credit, excluding the service
            // fee share the buyer also got back.
            amountUsd =
                (credited * input.refundAmountCents) / input.sessionTotalCents;
        }

        const [existing] = await db
            .select({
                refunded: sql<number>`COALESCE(SUM(${schema.stripeRefundTotals.amountUsd}), 0)`,
            })
            .from(schema.stripeRefundTotals)
            .where(eq(schema.stripeRefundTotals.sessionId, input.sessionId));
        if (credited != null) {
            amountUsd = Math.min(
                amountUsd,
                Math.max(0, credited - (existing?.refunded ?? 0)),
            );
        }
    }

    if (!(amountUsd > 0)) return;

    await db
        .insert(schema.stripeRefundTotals)
        .values({
            refundId: input.refundId,
            userId: input.userId,
            sessionId: input.sessionId ?? null,
            amountUsd,
        })
        .onConflictDoNothing({
            target: schema.stripeRefundTotals.refundId,
        });
}

/** Net refunds for a user: the total USD Stripe returned on their purchases. */
export function refundedSql(userId: string | SQL): SQL {
    return sql`(SELECT COALESCE(SUM(amount_usd), 0) FROM stripe_refund_totals WHERE user_id = ${userId})`;
}

/**
 * Net refunds recorded after the quest-rewards launch, for the launch-scoped
 * top-up quest sums: a refund of a pre-launch purchase must not eat into the
 * post-launch total. `created_at` is stored in milliseconds.
 */
export function refundedSinceLaunchSql(
    userId: string | SQL,
    launchCutoffMillis: number,
): SQL {
    return sql`(SELECT COALESCE(SUM(amount_usd), 0) FROM stripe_refund_totals WHERE user_id = ${userId} AND created_at >= ${launchCutoffMillis})`;
}
