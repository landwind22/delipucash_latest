# Architecture Decision Records (ADRs)

This directory contains **MADR 4.0** Architecture Decision Records governing DelipuCash. Within the **Diátaxis** documentation model, ADRs span **Explanation** (why a choice was made and which alternatives were rejected) and **Reference** (immutable constraints and automated confirmation checks).

## Conventions

* **Format:** [MADR 4.0](adr-template.md) with YAML frontmatter (`status`, `date`, `decision-makers`, `consulted`, `informed`) and the seven standard sections (`Context and Problem Statement`, `Decision Drivers`, `Considered Options`, `Decision Outcome`, `Consequences`, `Confirmation`, `More Information`).
* **Naming:** zero-padded four-digit sequence plus kebab-case slug (`NNNN-short-title.md`).
* **Review gate:** propose new or superseding ADRs via pull request alongside the code change they govern.
* **Immutability:** once `status: accepted`, never rewrite prior rationale. Mark superseded records `superseded by ADR-NNNN` and link the replacement ADR.
* **Fitness checks:** every accepted ADR must name concrete tests, workflows, or runtime probes under **Confirmation**.

## Index

| ADR | Title | Status | Date | Primary Confirmation |
| --- | --- | --- | --- | --- |
| [ADR-0001](0001-client-state-separation-zustand-tanstack-securestore.md) | Client state separation (Zustand, TanStack Query, SecureStore) | `accepted` | 2026-01-15 | `DelipuCash/__tests__/authSignOutCleanup.test.tsx` |
| [ADR-0002](0002-neon-postgres-and-vercel-cli-server-deployment.md) | Neon PostgreSQL and Vercel CLI server deployment | `accepted` | 2026-12-28 | `.github/workflows/deploy-server.yml`, `GET /api/health/ready` |
| [ADR-0003](0003-serverless-hardening-upstash-redis-and-sse-gating.md) | Serverless hardening with Upstash Redis and SSE gating | `accepted` | 2026-05-15 | `server/test/memoryCache.test.js`, `server/test/circuitBreaker.test.js` |
| [ADR-0004](0004-financial-integrity-three-phase-payouts-and-double-entry-ledger.md) | Financial integrity: three-phase payouts, double-entry ledger, and billing | `accepted` | 2026-12-27 | `server/test/financialIntegrity.test.mjs`, `server/test/ledger.test.ts`, `server/test/payoutQueue.test.ts`, `server/test/googleBilling.test.js` |
| [ADR-0005](0005-ad-monetization-integrity-iab-viewability-and-cross-screen-gating.md) | Ad monetization integrity, IAB viewability, and cross-screen gating | `accepted` | 2026-12-28 | `server/test/adSecurity.test.js`, `server/test/adIntegrity.test.js`, `DelipuCash/__tests__/adEngineAndRegistration.test.tsx`, `DelipuCash/__tests__/adDisplayAndIntegration.test.tsx` |
| [ADR-0006](0006-docs-as-code-diataxis-and-madr-4-traceability.md) | Docs-as-code organization with Diátaxis and MADR 4.0 | `accepted` | 2026-12-28 | Docs link, MADR, and contradiction checks in PR verification |

## Related

* [System Overview](../overview.md)
* [Tech Stack](../tech-stack.md)
* [Change & Audit Log](../../changelog.md)
* [Documentation Index](../../README.md)
