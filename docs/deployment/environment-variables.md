# Environment Variables

Reference for environment variables and CI secrets across the DelipuCash backend, mobile app, and GitHub Actions workflows. Never commit real secret values.

## Backend Variables (`server/.env` or Vercel Production)

### Database (Neon PostgreSQL 17)

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | Pooled PostgreSQL connection string (PgBouncer) for runtime queries |
| `DIRECT_DATABASE_URL` | Yes | Direct PostgreSQL connection string (required for `prisma migrate deploy`) |
| `PG_POOL_MAX` | No | Max `pg.Pool` connections per serverless instance (default: `5`) |

### Server & Auth

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `PORT` | No | `3000` | Local HTTP server port |
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` |
| `SERVER_URL` | Prod | `https://delipucash-latest.vercel.app` | Canonical backend base URL |
| `FRONTEND_URL`, `NETLIFY_URL` | No | — | Additional allowed CORS origins (`server/config/corsOptions.ts`) |
| `JWT_SECRET` | Yes | — | Signing secret (must be at least `32` characters in production) |
| `ACCESS_TOKEN_EXPIRES_IN` | No | `15m` | Access JWT lifetime |
| `REFRESH_TOKEN_DAYS` | No | `30` | Refresh token lifetime in days |
| `CRON_SECRET` | Prod | — | Auth secret for `/api/internal/jobs/reconcile-sweep` cron |
| `ENABLE_OPENAPI_SPEC` | No | `false` | When `true`, exposes `/api/openapi.json` without admin auth in production |
| `LOG_LEVEL` | No | — | Pino level (`fatal`–`silent`) |
| `SENTRY_DSN` | Prod | — | Sentry error reporting DSN |
| `OTEL_SERVICE_NAME` | No | `delipucash-server` | OpenTelemetry service name |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS` | No | — | Optional OTLP trace exporter endpoint and headers |

### Email (SMTP)

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `SMTP_HOST` | Yes | — | SMTP server hostname |
| `SMTP_PORT` | No | `587` | SMTP server port |
| `SMTP_SECURE` | No | — | TLS mode override for SMTP |
| `SMTP_USER` | Yes | — | SMTP username / sender account |
| `SMTP_PASS` | Yes | — | SMTP password or app password |
| `SUPPORT_EMAIL` | No | — | Support recipient address |

### Cloudflare R2 Storage

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `CLOUDFLARE_ACCOUNT_ID` | Yes | — | Cloudflare account ID |
| `R2_ACCESS_KEY_ID` | Yes | — | R2 S3-compatible access key |
| `R2_SECRET_ACCESS_KEY` | Yes | — | R2 S3-compatible secret key |
| `R2_BUCKET_NAME` | Yes | — | R2 bucket name |
| `R2_PUBLIC_URL` | No | `''` | Optional public CDN / `r2.dev` base URL |

### Payments, Billing & Attestation

For step-by-step live setup of Google Play Billing, RTDN Pub/Sub, RevenueCat, and `com.ionatec.DelipuCash` store configuration, see [Google Play Billing Production Setup](google-play-billing-production.md).

| Variable | Required | Description |
|----------|----------|-------------|
| `MTN_USER_ID`, `MTN_API_KEY`, `MTN_PRIMARY_KEY`, `MTN_DISBURSEMENT_KEY` | Yes (MTN) | MTN MoMo API credentials |
| `X_TARGET_ENVIRONMENT`, `X_CALLBACK_URL`, `MTN_BASE_URL` | Prod | MTN target env (`sandbox`/`production`) and callback URL |
| `AIRTEL_CLIENT_ID`, `AIRTEL_CLIENT_SECRET`, `AIRTEL_PIN`, `AIRTEL_CALLBACK_URL` | Yes (Airtel) | Airtel Money API credentials and callback URL |
| `AIRTEL_BASE_URL`, `AIRTEL_COUNTRY`, `AIRTEL_CURRENCY`, `AIRTEL_MSISDN_FORMAT` | No | Optional Airtel endpoint, locale, and MSISDN format overrides |
| `CALLBACK_SECRET` | Prod | HMAC-SHA256 secret for verifying MoMo webhook callbacks |
| `GOOGLE_PLAY_PACKAGE_NAME`, `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`, `GOOGLE_PLAY_PUBSUB_AUDIENCE`, `GOOGLE_PLAY_PUBSUB_SERVICE_ACCOUNT_EMAIL` | Prod (Billing) | Google Play Developer API / RTDN verification configuration |
| `GOOGLE_APPLICATION_CREDENTIALS_JSON` | No | Optional Google credentials JSON fallback |
| `REVENUECAT_SECRET_API_KEY`, `REVENUECAT_WEBHOOK_AUTH_TOKEN`, `REVENUECAT_WEBHOOK_SECRET` | Prod (Billing) | RevenueCat API and webhook verification credentials |
| `PLAY_INTEGRITY_PACKAGE_NAME`, `ANDROID_SHA256_FINGERPRINT` | Prod | Android attestation and App Links verification |
| `APPLE_TEAM_ID`, `APPLE_APP_ATTEST_ENV`, `APPLE_BUNDLE_ID` | Prod (iOS) | Apple App Attest and Universal Links configuration |
| `ALLOW_UNVERIFIED_IOS_PAYOUTS` | No | Temporary override flag for unverified iOS payout attestation |

### AI Survey Builder, Payout Queue & Shared State

| Variable | Required | Description |
|----------|----------|-------------|
| `NVIDIA_API_KEY`, `NVIDIA_MODEL`, `NVIDIA_BASE_URL` | Optional | Primary OpenAI-compatible LLM provider (`moonshotai/kimi-k2.6`) |
| `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_BASE_URL` | Optional | Fallback LLM provider (`llama-3.3-70b-versatile`) |
| `PAYOUT_QUEUE_MODE` | No | `'inline'` or `'qstash'` async payout execution mode |
| `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | Optional (Queue) | Upstash QStash async payout queue credentials and signing keys |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Recommended (prod) | Fail-open shared state for circuit breakers, token locks, and nonces |
| `REALTIME_SSE_ENABLED` | No (default `false`) | Leave `false` on Vercel serverless; see [ADR-0003](../architecture/decisions/0003-serverless-hardening-upstash-redis-and-sse-gating.md) |

## Frontend Variables (`DelipuCash/.env` or `eas.json`)

| Variable | Required | Example | Description |
|----------|----------|---------|-------------|
| `EXPO_PUBLIC_API_URL` | Yes | `https://delipucash-latest.vercel.app` | Backend API base URL |
| `EXPO_PUBLIC_ENABLE_DIRECT_MOMO` | No | `false` | Enables direct MoMo UI paths when configured |
| `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY`, `EXPO_PUBLIC_REVENUECAT_IOS_KEY` | Prod (Billing) | — | RevenueCat public SDK keys for Android and iOS |
| `EXPO_PUBLIC_TAWK_PROPERTY_ID`, `EXPO_PUBLIC_TAWK_WIDGET_ID` | No | — | Live chat support widget configuration |

Only variables prefixed with `EXPO_PUBLIC_` are bundled into the mobile app. Never place secrets in `EXPO_PUBLIC_*`.

## CI / GitHub Actions Secrets (`landwind22/delipucash_latest`)

| Secret | Workflow | Status / Purpose |
|--------|----------|------------------|
| `DIRECT_DATABASE_URL` | `Deploy Server` | Active (`mode=direct`): direct Neon PostgreSQL URL for `prisma migrate deploy` |
| `DATABASE_URL` | `Deploy Server` | Active (`mode=direct`): pooled Neon PostgreSQL URL |
| `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | `Deploy Server` | Optional (`mode=vercel`): pulls env from Vercel instead of using direct DB secrets |
| `GITGUARDIAN_API_KEY` | `Secret Scan` | Optional: enabled only when repo variable `ENABLE_GGSHIELD=true` |

## Managing Variables

```bash
vercel env ls --environment=production
vercel env add <NAME> production
gh secret list --repo landwind22/delipucash_latest
```
