# Database Guide

## Table of Contents

- [Prisma Setup](#prisma-setup)
- [Connection Pooling](#connection-pooling)
- [Caching](#caching)
- [Query Optimization](#query-optimization)
- [Migration Workflow](#migration-workflow)
- [Seeding](#seeding)

## Prisma Setup

**File:** `server/lib/prisma.mjs`

The Prisma client and `pg.Pool` bundle are cached unconditionally on `globalThis.__delipucashPrisma` to prevent connection leaks across warm Vercel serverless invocations:

```javascript
const globalForPrisma = globalThis;
const existing = globalForPrisma.__delipucashPrisma;
const bundle = existing || createPrismaInstance();
if (!existing) {
  globalForPrisma.__delipucashPrisma = bundle;
}
const prisma = bundle.client;
export async function disconnectPrisma() {
  try {
    await bundle.client.$disconnect();
  } finally {
    await bundle.pool.end().catch(() => {});
  }
}
export default prisma;
```

## Connection Pooling

| Parameter | Value | Purpose |
|-----------|-------|---------|
| Max connections | `PG_POOL_MAX` (default `5`) | Bounded per serverless instance behind PgBouncer |
| Idle timeout | `20` seconds | Free unused connections |
| Connection timeout | `10` seconds | Fail fast |

### Runtime vs Migration URLs (Neon PostgreSQL 17)

| Context | URL | Purpose |
|---------|-----|---------|
| Runtime queries | `DATABASE_URL` | Pooled PgBouncer connection |
| Migrations | `DIRECT_DATABASE_URL` | Direct PostgreSQL connection (DDL statements) |

Prisma migrations require a direct connection because PgBouncer transaction mode does not support all DDL operations.

## Caching

> **Important:** `cacheStrategy` (Prisma Accelerate) is **not** in use. The runtime uses `@prisma/adapter-pg`, which ignores `cacheStrategy`.

Read caching runs in-process via `server/lib/memoryCache.mjs` (TTL + approximate-LRU cache per serverless instance), while shared state (circuit breakers, OAuth token locks, Play Integrity nonces) uses fail-open Upstash Redis via `server/lib/redis.mjs`. See [Serverless Hardening](../backend/serverless-hardening.md) and [ADR-0003](../architecture/decisions/0003-serverless-hardening-upstash-redis-and-sse-gating.md).

## Query Optimization

**File:** `server/lib/queryStrategies.mjs`

- Maximum page size: `100` items; default ordering: `createdAt DESC`.
- Denormalized counters (`Video.likes`, `Video.views`, `Survey.responsesSubmitted`) maintained atomically via Prisma `$transaction` or guarded `updateMany`.
- N+1 prevention via `_count` aggregates rather than per-row `COUNT(*)` queries.

## Migration Workflow

See [ADR-0002](../architecture/decisions/0002-neon-postgres-and-vercel-cli-server-deployment.md).

### Development

```bash
cd server && npx prisma migrate dev --name descriptive_name
cd server && npx prisma migrate reset
```

### Production (Out-of-Band)

Migrations are **not** run during `vercel-build`. They are applied by `.github/workflows/deploy-server.yml` on `push` to `main` (touching `server/**` or the workflow) and via `workflow_dispatch`:

1. `npm ci` and `npx prisma validate` always run and fail hard on invalid schema.
2. `Check migration credentials` selects:
   - `mode=vercel` when `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` are set (pulls production env via Vercel CLI and validates DB keys with `dotenv` + `DOTENV_CONFIG_PATH`).
   - `mode=direct` when `DIRECT_DATABASE_URL` or `DATABASE_URL` GitHub Actions secrets are set (active on `landwind22/delipucash_latest`).
   - `mode=none` otherwise (emits a warning and skips remote migration steps).
3. Runs `npx prisma migrate deploy` followed by `npx prisma migrate status`.

Manual out-of-band apply:

```bash
cd server && DIRECT_DATABASE_URL="postgresql://..." npx prisma migrate deploy
```

### Migration History

There are **44 migrations** in `server/prisma/migrations/` spanning `20260205111806_latest` through `20261227140000_add_support_tables`, including:

| Range | Highlights |
|-------|------------|
| `20260205`–`20260227` | Core schema, rewards, surveys, video likes/bookmarks, 2FA rate limiting, redemptions, referrals, idempotency keys, magic links |
| `20260302`–`20260611` | `LISTEN/NOTIFY` triggers, subscription pricing config, Play Store blockers, question tags, `AdImpression`/`AdClick` event tables, `VideoViewEvent`, survey response cap guard |
| `20261226`–`20261227` | `security_and_integrity_hardening`, `dec2026_roadmap_ledger_queue_attest`, `add_support_tables` |

List the full history locally with `ls -1 server/prisma/migrations`.

## Seeding

```bash
cd server && npm run db:seed
cd server && npm run seed:mock
cd server && npm run db:studio
```
