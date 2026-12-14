CREATE TABLE stripe_refund_totals (
    refund_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
    session_id TEXT,
    amount_usd REAL NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX idx_stripe_refund_totals_user_id ON stripe_refund_totals(user_id);
CREATE INDEX idx_stripe_refund_totals_session_id ON stripe_refund_totals(session_id);
