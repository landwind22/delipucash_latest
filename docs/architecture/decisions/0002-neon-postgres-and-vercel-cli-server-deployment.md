---
status: accepted
date: 2026-12-28
decision-makers:
  - Engineering team
consulted: []
informed: []
---

# ADR-0002: Neon PostgreSQL and Vercel CLI Server Deployment

## Context and Problem Statement

DelipuCash runs an Express `5.3` backend (`server/`) as a single Vercel Serverless Function on project `delipucash-latest` (`Root Directory: server`, Node.js `>=24.0.0 <27.0.0`). Earlier outages and deployment friction stemmed from an unreachable Supabase project, native ABI crashes from `@sentry/profiling-node`, root-directory deployment mismatches when running `vercel deploy` inside `server/`, unignored 162 MB APKs causing 347.2 MB root uploads, and a `Deploy Server` workflow that raced Git deploys or exited `2` when Vercel CLI secrets were absent on the new GitHub repository (`landwind22/delipucash_latest`).

## Decision Drivers

* Reliable PostgreSQL hosting with separate pooled runtime (`DATABASE_URL`) and direct DDL migration (`DIRECT_DATABASE_URL`) URLs
* Zero native-ABI runtime dependencies sensitive to Vercel Node.js version upgrades
* Single fast, repeatable backend deployment path (`server/` only, under ~2 MB upload)
* Deterministic out-of-band Prisma migrations with schema validation on every `main` change
* No false-red CI failures when migrating GitHub repositories or secrets

## Considered Options

* Keep `vercel deploy` inside `server/` with Supabase and inline `prisma migrate deploy` during `vercel-build`
* Deploy `server/` from repository root via Vercel CLI scoped by root `.vercelignore`, run Prisma migrations out-of-band via `.github/workflows/deploy-server.yml` against Neon PostgreSQL, and remove `@sentry/profiling-node`
* Provision a separate Vercel project for `server/` and migrate all client URLs, CORS origins, and external webhooks

## Decision Outcome

Chosen option: "Deploy `server/` from repository root via Vercel CLI scoped by root `.vercelignore`, run Prisma migrations out-of-band via `.github/workflows/deploy-server.yml` against Neon PostgreSQL, and remove `@sentry/profiling-node`", because it preserves existing production env vars, mobile `EXPO_PUBLIC_API_URL`, RevenueCat/Google Play/MoMo webhooks, and Android App Links while shrinking uploads from 844 files / 347.2 MB to 179 files / 1.5 MB.

### Pros and Cons of the Options

#### `vercel deploy` inside `server/` + build-time migrations

* Good, because fewer root dotfiles are needed.
* Bad, because fails against `Root Directory: server` (`<repo>/server/server does not exist`).
* Bad, because running `prisma migrate deploy` during serverless builds risks partial migrations and couples builds to DB availability.

#### Root-scoped Vercel CLI deploy + Neon + out-of-band `Deploy Server` workflow

* Good, because root [`.vercelignore`](../../../.vercelignore) excludes `DelipuCash/`, APKs, docs, tests, scripts, and local env files (179 files / 1.5 MB upload, ~46s total deploy).
* Good, because root [`.gitignore`](../../../.gitignore) ignores `.vercel/` metadata cleanly.
* Good, because [deploy-server.yml](../../../.github/workflows/deploy-server.yml) always runs `npm ci` + `npx prisma validate`, supports `mode=direct` (`DIRECT_DATABASE_URL`/`DATABASE_URL` secrets) or `mode=vercel` (`VERCEL_TOKEN`/`VERCEL_ORG_ID`/`VERCEL_PROJECT_ID`), and warns cleanly when secrets are absent.
* Bad, because operators must remember to invoke `vercel deploy --prod --yes` from the repository root rather than `server/`.

#### Separate Vercel project and domain migration

* Good, because cleanly decouples from the legacy `mpairwe7/delipucash_latest` Git link.
* Bad, because requires cloning 47 production env vars, updating mobile builds, and re-pointing external webhooks, App Links, and cron schedules.

## Consequences

* Good, because `server/lib/prisma.mjs` uses `@prisma/adapter-pg` with `pg.Pool` (`globalThis.__delipucashPrisma` singleton) and zero native profiling binaries.
* Good, because additive Prisma migrations (`44` total) run strictly out-of-band via `Deploy Server` (`mode=direct`) or local `npx prisma migrate deploy`.
* Bad, because Vercel's Git integration remains linked to `mpairwe7/delipucash_latest` until the Vercel GitHub App is installed on `landwind22` and re-linked via `vercel git connect`.
* Neutral, because `server/vercel.json` keeps `ignoreCommand: test "$VERCEL_ENV" != "production"` so Git preview builds stay skipped.

## Confirmation

* `vercel deploy --dry --json` from repo root includes only `server/` runtime files + `.vercelignore` (`179` files, `MISSING: []`, `BAD: []`).
* `.github/workflows/deploy-server.yml` runs `npm ci`, `npx prisma validate`, `npx prisma migrate deploy`, and `npx prisma migrate status` on `main`.
* Runtime probes confirm `GET /api/health` (`200 OK`) and `GET /api/health/ready` (`200 READY`, `database.status: "healthy"`).
* Deployment runbooks live in [backend-vercel.md](../../deployment/backend-vercel.md) and [database.md](../../backend/database.md).

## More Information

* Delivered in PR `#4` (`dc4b7ef`).
* Related source: [server/vercel.json](../../../server/vercel.json), [server/lib/prisma.mjs](../../../server/lib/prisma.mjs), [server/prisma.config.ts](../../../server/prisma.config.ts), [deploy-server.yml](../../../.github/workflows/deploy-server.yml).
* See [ADR-0003](0003-serverless-hardening-upstash-redis-and-sse-gating.md) and [Change & Audit Log](../../changelog.md).
