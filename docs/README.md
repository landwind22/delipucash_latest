# DelipuCash Documentation

> A mobile rewards platform where users earn cash by answering questions, completing surveys, and watching videos — with instant MTN & Airtel Mobile Money payouts.

Documentation follows the **Diátaxis** framework (Tutorials, How-To Guides, Reference, Explanation) paired with **MADR 4.0** Architecture Decision Records. See [ADR-0006](architecture/decisions/0006-docs-as-code-diataxis-and-madr-4-traceability.md).

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Mobile App | React Native `0.81.5` + Expo SDK `54` (`54.0.35`, TypeScript `5.9.3`) |
| Routing | Expo Router `6.0.24` (file-based) |
| UI State | Zustand `5.0.3` (`20` stores, persisted via AsyncStorage) |
| Server State | TanStack Query `5.101.2` |
| Animations | React Native Reanimated `4.1.7` |
| Backend | Express `5.3.0` + Node.js `24+` (`>=24.0.0 <27.0.0`, `npm`) |
| Database | Neon PostgreSQL + Prisma `7.10.1` (`@prisma/adapter-pg`, `44` migrations) |
| Shared State / Cache | Upstash Redis (fail-open) + bounded in-process TTL cache |
| File Storage | Cloudflare R2 (S3-compatible) |
| Payments & Billing | MTN MoMo + Airtel Money + Google Play Billing / RevenueCat `9.15.2` |
| Real-time | Expo Push + TanStack polling (`REALTIME_SSE_ENABLED` off by default) |
| Auth | JWT (access + refresh tokens) with email-based 2FA (CSPRNG OTP, timing-safe comparison) |
| Backend Deploy | Vercel Serverless Functions (root-scoped CLI deploy via `.vercelignore`) |
| Mobile Deploy | EAS Build (iOS + Android) |

## Repository Structure

```text
delipucash_latest/
├── .github/workflows/       # CI, Secret Scan, Visual regression, Deploy Server
├── .vercelignore            # Scopes root Vercel CLI deploy to server/ runtime files
├── DelipuCash/              # React Native + Expo frontend (Bun 1.3.10)
│   ├── app/                 # Screens (46 route files)
│   ├── components/          # Reusable UI components (171 files)
│   ├── store/               # Zustand stores (20 stores)
│   ├── services/            # API client, TanStack Query hooks
│   ├── utils/               # Theme, validation, helpers
│   ├── hooks/               # Custom React hooks
│   ├── __tests__/           # Jest suites (65 files)
│   └── types/               # TypeScript type definitions
├── server/                  # Express 5 backend (Node.js 24+, npm)
│   ├── api/                 # Vercel serverless entry point
│   ├── controllers/         # Route handlers
│   ├── routes/              # Express route definitions
│   ├── lib/                 # Prisma, R2, Redis, cache, ledger, payout queue, OpenAPI
│   ├── utils/               # Auth middleware, token utils, rate limits
│   ├── prisma/              # Schema, 44 migrations, seed
│   ├── test/                # Node test runner suites (33 files, 257 tests)
│   └── scripts/             # Seeding, OpenAPI generation, ledger backfill
└── docs/                    # Diátaxis documentation + MADR 4.0 ADRs
```

## Documentation Map (Diátaxis)

### Tutorials (Learning-Oriented)

- [Getting Started](getting-started.md) — First-time local setup for mobile and backend

### How-To Guides (Task-Oriented)

- [Deployment Overview](deployment/README.md) — Infrastructure summary and quick commands
- [Backend Deployment (Vercel CLI)](deployment/backend-vercel.md) — Deploying `server/` from repository root and running migrations
- [Frontend Deployment (EAS)](deployment/frontend-eas.md) — Mobile builds and releases
- [Google Play Billing Production Setup](deployment/google-play-billing-production.md) — End-to-end Play Console, RTDN, RevenueCat, Vercel, and EAS runbook (`com.ionatec.DelipuCash`)
- [Contributing Guide](contributing/README.md) — Code style, branch/PR workflow, ADR process
- [Testing Guide](contributing/testing.md) — Server Node test runner, mobile Jest, visual regression, manual checklists

### Reference (Information-Oriented)

- [Tech Stack](architecture/tech-stack.md) — Pinned versions, modules, and infrastructure services
- [Data Model](architecture/data-model.md) — Prisma models, enums, and relations
- [API Reference](backend/api-reference.md) — REST endpoints organized by domain
- [Environment Variables](deployment/environment-variables.md) — Backend, frontend, and CI / GitHub Actions secrets
- [Database Guide](backend/database.md) — Prisma pooling, caching, and migration workflow
- [Backend Overview](backend/README.md) — Server layout and scripts
- [Frontend Overview](frontend/README.md) — Mobile layout and conventions
- [Navigation](frontend/navigation.md) — Route tree, deep linking, auth flow
- [Screens](frontend/screens.md) — App screens by feature area
- [Components](frontend/components.md) — Component library reference
- [Services](frontend/services.md) — API client and hooks
- [Design System](frontend/theming.md) — Tokens, colors, typography
- [P0 Play Store Blockers](p0-play-store-blockers.md) — Store compliance checklist

### Explanation (Understanding-Oriented)

- [Architecture Decision Records (MADR 4.0)](architecture/decisions/README.md) — Immutable decision records (`ADR-0001`–`ADR-0006`) and confirmation checks
- [System Overview](architecture/overview.md) — Diagrams, request pipeline, and payout flows
- [Serverless Hardening](backend/serverless-hardening.md) — Connection, state, and caching design
- [Authentication](backend/authentication.md) — JWT, 2FA, sessions, password reset
- [Payments](backend/payments.md) — MTN/Airtel integration and three-phase redemption design
- [Real-time (SSE)](backend/realtime.md) — Optional event streaming architecture
- [File Storage (R2)](backend/storage.md) — Cloudflare R2 presigned upload architecture
- [State Management](frontend/state-management.md) — Zustand + TanStack Query + SecureStore separation
- [Performance](frontend/performance.md) — Rendering, list, and media optimization rationale
- [Change & Audit Log](changelog.md) — Dated record of substantive changes (what, why, invariants, PRs)

## Recent Changes

### December 2026

- **Docs-as-Code & MADR 4.0 ADRs** — Adopted Diátaxis organization and MADR 4.0 records (`ADR-0001`–`ADR-0006`), aligned stack/migration/testing docs, and configured `DIRECT_DATABASE_URL` + `DATABASE_URL` GitHub Actions secrets for `Deploy Server`.
- **Vercel CLI Deployment Standardization (PR #4, `dc4b7ef`)** — Added root `.vercelignore` (179 files / 1.5 MB upload vs 844 files / 347.2 MB), ignored `.vercel/` in `.gitignore`, hardened `.github/workflows/deploy-server.yml` (`mode=direct` / `mode=vercel` / `mode=none`), and aligned deploy docs.
- **Ad Engine, Display & Emulator Regression Fixes (PRs #1–#3)** — Hardened `AdController.mjs`, ad event queue generation guards, registration/admin review, ad display components, cross-screen gating, and API 37 emulator UI/sheet/back-navigation fixes.
- **Billing, Admin Hardening & Support (PRs #44–#59)** — Wired Google Play Billing & RevenueCat webhooks, double-entry ledger, durable payout queue, device attestation, `/api/support`, RBAC admin hardening, YouTube playback/channels, and question/survey/welcome/home/profile UX improvements.

### May 2026

- **Serverless Hardening** — Gated SSE + PostgreSQL `LISTEN/NOTIFY` behind `REALTIME_SSE_ENABLED` (off by default); added fail-open Upstash Redis for shared circuit-breaker state, MTN/Airtel token cache/locks, and Play Integrity nonce replay protection; added in-process TTL caching (`server/lib/memoryCache.mjs`). See [Serverless Hardening](backend/serverless-hardening.md).
