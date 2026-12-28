---
status: accepted
date: 2026-12-27
decision-makers:
  - Engineering team
consulted: []
informed: []
---

# ADR-0004: Financial Integrity — Three-Phase Payouts, Double-Entry Ledger, and Billing

## Context and Problem Statement

DelipuCash handles real-money disbursements via MTN MoMo and Airtel Money as well as revenue collections through Google Play Billing and RevenueCat subscriptions. Holding PostgreSQL transactions open during external HTTP calls risks deadlocks and timeouts, while non-atomic balance updates allow double-spends, dropped refunds, or unverified webhook state transitions.

## Decision Drivers

* Eliminate double-spending and lost refunds during mobile-money payouts
* Maintain an auditable, balanced record of monetary movements
* Separate provider-specific auth, formatting, and status mapping
* Verify webhook authenticity server-side before mutating subscription or payment state

## Considered Options

* Single DB transaction wrapping external payment provider HTTP requests
* Three-phase transaction pattern (atomic deduct → external provider call → atomic finalize/refund) backed by a double-entry ledger, durable payout queue, split provider modules, and verified billing webhooks
* Best-effort fire-and-forget balance updates with manual reconciliation

## Decision Outcome

Chosen option: "Three-phase transaction pattern (atomic deduct → external provider call → atomic finalize/refund) backed by a double-entry ledger, durable payout queue, split provider modules, and verified billing webhooks", because it guarantees atomic balance invariants without holding database locks over unreliable external networks.

### Pros and Cons of the Options

#### Single DB transaction around HTTP calls

* Good, because conceptually simple.
* Bad, because external latency locks rows, exhausts pool connections, and fails badly on network timeouts after money leaves the provider.

#### Three-phase pattern + double-entry ledger + verified billing

* Good, because Phase 1 atomically verifies and reserves points, Phase 2 executes provider HTTP calls outside the DB lock, and Phase 3 finalizes or refunds idempotently.
* Good, because `server/lib/mtnConfig.mjs` and `server/lib/airtelConfig.mjs` isolate provider quirks while `verifyCallbackSignature` in `server/controllers/paymentController.mjs` verifies HMAC callbacks.
* Good, because `server/lib/ledger.ts`, `server/lib/payoutQueue.ts`, and `server/controllers/billingController.mjs` (`server/lib/googlePlayBilling.mjs`) centralize accounting, retryable payout execution, and Google Play / RevenueCat webhook verification.
* Bad, because requires reconciliation sweeps (`CRON_SECRET` cron at `/api/internal/jobs/reconcile-sweep`) for stuck `PENDING` operations.

#### Fire-and-forget balance updates

* Good, because lowest code complexity.
* Bad, because creates unacceptable financial drift and fraud risk.

## Consequences

* Good, because `SUCCESSFUL` payments cannot revert and duplicate callbacks/retries stay idempotent.
* Good, because server-side billing webhooks drive subscription entitlements rather than trusting client purchase flags.
* Bad, because payout debugging spans ledger entries, queue state, and provider references.
* Neutral, because survey cash payouts remain dormant-by-design until escrow/funding exists (respondents earn config-driven points).

## Confirmation

* `server/test/financialIntegrity.test.mjs` verifies state transitions and atomic guards.
* `server/test/ledger.test.ts` verifies double-entry ledger invariants.
* `server/test/payoutQueue.test.ts` verifies durable payout queueing and retry behavior.
* `server/test/googleBilling.test.js` and `DelipuCash/__tests__/googleBillingFlows.test.tsx` verify billing catalog, RTDN, and RevenueCat flows.

## More Information

* Google Play Billing, RevenueCat webhooks, and revenue collections delivered in PR `#59` (`74aedfd`).
* Related source: [server/lib/ledger.ts](../../../server/lib/ledger.ts), [server/lib/payoutQueue.ts](../../../server/lib/payoutQueue.ts), [server/lib/mtnConfig.mjs](../../../server/lib/mtnConfig.mjs), [server/lib/airtelConfig.mjs](../../../server/lib/airtelConfig.mjs), [server/lib/googlePlayBilling.mjs](../../../server/lib/googlePlayBilling.mjs), [server/controllers/billingController.mjs](../../../server/controllers/billingController.mjs).
* See [Payments Guide](../../backend/payments.md) and [Google Play Billing](../../../DelipuCash/docs/GOOGLE_PLAY_BILLING.md).
