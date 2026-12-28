# Backend — Vercel Deployment

The Express.js backend deploys as a single Vercel Serverless Function, with Prisma ORM connecting to a Neon-hosted PostgreSQL database. See [ADR-0002](../architecture/decisions/0002-neon-postgres-and-vercel-cli-server-deployment.md).

## Table of Contents

- [Vercel Configuration](#vercel-configuration)
- [Build Process](#build-process)
- [Serverless Function](#serverless-function)
- [Database Migrations](#database-migrations)
- [CORS Configuration](#cors-configuration)
- [SSE Considerations](#sse-considerations)
- [Monitoring](#monitoring)
- [Troubleshooting](#troubleshooting)

## Vercel Configuration

**File:** `server/vercel.json`

```json
{
  "version": 2,
  "name": "delipucash-server",
  "framework": null,
  "installCommand": "npm install",
  "buildCommand": "npm run vercel-build",
  "ignoreCommand": "test \"$VERCEL_ENV\" != \"production\"",
  "rewrites": [
    {
      "source": "/(.*)",
      "destination": "/api/index.js"
    }
  ],
  "crons": [
    {
      "path": "/api/internal/jobs/reconcile-sweep",
      "schedule": "0 2 * * *"
    }
  ],
  "functions": {
    "api/index.js": {
      "maxDuration": 60,
      "includeFiles": "{public/**,config/*.ts,controllers/*.ts,lib/*.ts,routes/*.ts,utils/*.ts}"
    }
  }
}
```

### Key Settings

| Setting | Value | Purpose |
|---------|-------|---------|
| `name` | `delipucash-server` | Vercel deployment name |
| `framework` | `null` | Custom Express serverless function |
| `installCommand` | `npm install` | Installs backend dependencies (`server/package-lock.json`) |
| `buildCommand` | `npm run vercel-build` | Runs `prisma generate` (no migrate) |
| `ignoreCommand` | `test "$VERCEL_ENV" != "production"` | Skips preview builds via Git integration |
| `maxDuration` | `60s` | Maximum function execution time |
| `rewrites` | `/(.*) → /api/index.js` | All requests routed to single entry point |
| `crons` | `/api/internal/jobs/reconcile-sweep` (`0 2 * * *`) | Daily reconciliation sweep |
| `includeFiles` | `{public/**,config/*.ts,controllers/*.ts,lib/*.ts,routes/*.ts,utils/*.ts}` | Bundles static assets and runtime TypeScript modules |

### Deploying via Vercel CLI

The linked Vercel project (`delipucash-latest`) sets **Root Directory** to `server` and targets Node.js `>=24.0.0 <27.0.0` (`server/package.json` `engines`). A root `.vercelignore` excludes `DelipuCash/`, APKs, docs, tests, scripts, and local env files so uploads contain only `server/` runtime files.

> **Always run `vercel deploy` from the repository root — never inside `server/`.** Running it inside `server/` fails with `<repo>/server/server does not exist` because `Root Directory` is already set to `server`.

```bash
vercel deploy --dry
vercel deploy --prod --yes
```

## Build Process

The `vercel-build` script in `server/package.json`:

```json
{
  "scripts": {
    "vercel-build": "prisma generate"
  }
}
```

### Build Steps

1. **Install** — `npm install` installs all dependencies (Node.js 24+, `engines`: `>=24.0.0 <27.0.0`)
2. **Generate** — `prisma generate` generates the Prisma Client for the deployed environment
3. **Deploy** — Vercel bundles `api/index.js` as a serverless function

> **Migrations are not run during `vercel-build`.** `server/prisma.config.ts` falls back to `''` when DB URLs are absent on the build host, and running `migrate deploy` inside a serverless build is an anti-pattern. Apply migrations out-of-band — see *Database Migrations* below.

### Entry Point

**File:** `server/api/index.js`

This file exports the Express app as a Vercel serverless function handler. All routes (`/api/auth/*`, `/api/videos/*`, `/api/questions/*`, etc.) are handled by this single function.

## Serverless Function

### Limits

| Limit | Value |
|-------|-------|
| Max duration | 60 seconds |
| Max payload | 4.5 MB (Vercel default) |
| Cold start | ~2-5 seconds (Prisma Client init) |
| Memory | 1024 MB (Vercel default) |
| Regions | Auto (defaults to `iad1`) |

### Cold Start Optimization

The Prisma Client uses a singleton pattern to avoid re-initialization on warm invocations:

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

## Database Migrations

### Automated Migrations (`Deploy Server`)

`.github/workflows/deploy-server.yml` runs on `main` pushes touching `server/**` or the workflow (and on `workflow_dispatch`):

- Always executes `npm ci` and `npx prisma validate`.
- Selects `mode=vercel` when `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` secrets are set, `mode=direct` when `DIRECT_DATABASE_URL` or `DATABASE_URL` secrets are set (active on `landwind22/delipucash_latest`), or `mode=none` (warns and skips remote migrations).
- Runs `npx prisma migrate deploy` followed by `npx prisma migrate status`.

### Deploying Migrations Manually

Migrations are **not** applied during `vercel-build` — run them out-of-band against the production database:

```bash
cd server && DIRECT_DATABASE_URL="postgresql://..." npx prisma migrate deploy
```

### Creating New Migrations

Development only — never run `migrate dev` against production:

```bash
cd server && npx prisma migrate dev --name describe_your_change
```

### Migration History

The project has 44 migrations tracking schema evolution. See [Database Guide](../backend/database.md) for details.

## CORS Configuration

CORS is configured in `server/config/corsOptions.ts` using an explicit allowlist: `PROD_ORIGINS` (`https://delipucash-latest.vercel.app`, Netlify origin), `DEV_ORIGINS` (`localhost`/`127.0.0.1` ports `3000` and `8081`) when not in production, plus optional `FRONTEND_URL` and `NETLIFY_URL` env origins. Unknown origins are rejected with HTTP `403`.

Set `FRONTEND_URL` in Vercel environment variables when adding a custom web origin in production.

## SSE Considerations

Vercel Serverless Functions have a maximum execution time (60s configured). This affects Server-Sent Events:

| Constraint | Handling |
|-----------|----------|
| 60s function timeout | Intentional `CONNECTION_TTL_MS = 25s` close with `event: reconnect`; client resumes via `Last-Event-ID` |
| No persistent connections | SSE stream closes cleanly at 25s; client resumes |
| Heartbeat interval | 15 seconds (`SSE_HEARTBEAT_MS`, emits `:heartbeat <timestamp>`) |
| Fallback | JSON poll endpoint at `/api/sse/poll` for environments where SSE is unreliable |

The SSE implementation stores events in the `SSEEvent` database table, enabling resumption after disconnection.

## Monitoring

### Vercel Dashboard

- **Functions tab** — Invocation count, duration, errors
- **Logs tab** — Real-time function logs
- **Analytics** — Request volume, response times, error rates

### Health Endpoints

| Endpoint | Purpose |
|----------|---------|
| `GET /api/health` | Quick health check |
| `GET /api/health/ready` | Readiness check (includes DB connectivity & latency) |
| `GET /api/health/ping` | Simple ping/pong |

## Troubleshooting

### Common Issues

**Migration fails out-of-band**
- Ensure `DATABASE_URL` and `DIRECT_DATABASE_URL` are set in Vercel environment variables
- `DIRECT_DATABASE_URL` should bypass connection pooling (direct connection) for migrations

**Cold start timeouts**
- First request after idle may take 2-5 seconds
- Prisma Client generation is the main contributor
- Consider Vercel's "Always On" or "Fluid Compute" for latency-sensitive endpoints

**CORS errors**
- Verify the request origin is listed in `PROD_ORIGINS` / `DEV_ORIGINS` (`server/config/corsOptions.ts`) or matches `FRONTEND_URL` / `NETLIFY_URL`

**Function timeout (60s)**
- File uploads: Use presigned URLs (client uploads directly to R2)
- Large queries: Add pagination (`?page=&limit=`)
- Payment webhooks: Process asynchronously where possible

### Environment Variables

See [Environment Variables](environment-variables.md) for the complete list of required backend variables.
