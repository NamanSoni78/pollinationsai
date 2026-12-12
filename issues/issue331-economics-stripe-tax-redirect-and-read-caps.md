# Issue 331 — Credentialed Redirect Following Bypassing Host Pinning and Unbounded Reads in `stripe-customer-tax.py`

- **Severity:** High (host-pinning bypass on `files.stripe.com` and credentialed redirect forwarding of `STRIPE_API_KEY` / `STRIPE_KOFI_API_KEY` / `TINYBIRD_OPS_INGEST_TOKEN`, plus unbounded memory reads)
- **Affected:** `operations/dashboards/economics/ingest/stripe-customer-tax.py:24-68`
- **Base commit:** `pollinations/pollinations` `main` @ `4378408`
- **Fix branch:** `solution331-economics-stripe-tax-redirect-and-read-caps` (`0ae569b`)
- **PR:** https://github.com/NamanSoni78/pollinationsai/pull/381

## Root Cause

1. `request()` attached `Authorization: Bearer {token}` and called `urllib.request.urlopen()` with Python's default redirect handler, automatically following 3xx redirects. This bypassed the initial `files.stripe.com` / `https` check on `report["result"]["url"]` if an upstream response returned a 3xx redirect to another host or plaintext HTTP.
2. `response.read()` buffered responses without any byte limit, and `month` / `report_id` inputs were not bounded by strict regex validation.

## Safe Offline Verification (`$0` live spend)

- Offline Python `unittest` (`5/5` pass): verified disallowed host/scheme/port/credential rejection, `_NoRedirectHandler` 302 refusal, oversized response rejection (`> max_bytes`), valid bounded response read, and malformed `month` rejection.

## Fix

- Replaced default `urlopen` with `_NO_REDIRECT_OPENER = build_opener(_NoRedirectHandler())` that fails closed on all 3xx redirects.
- Enforced an HTTPS-only host allowlist (`api.stripe.com`, `files.stripe.com`, `api.europe-west2.gcp.tinybird.co`) without credentials or custom ports in `_validate_target_url()`.
- Bounded reads (`1 MiB` for API JSON, `32 MiB` for Stripe CSV reports) and added strict regex checks for `YYYY-MM` and `frr_*` report IDs.
