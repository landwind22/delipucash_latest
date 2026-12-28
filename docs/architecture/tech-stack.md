# Tech Stack

## Frontend

| Technology | Version | Purpose |
|-----------|---------|---------|
| React Native | `0.81.5` | Cross-platform mobile framework |
| Expo SDK | `54.0.35` | Managed native modules & build tooling |
| React | `19.1.0` | UI library |
| TypeScript | `5.9.3` | Type safety |
| Expo Router | `6.0.24` | File-based navigation |
| Zustand | `5.0.3` | Client-side UI state (`20` stores) |
| TanStack Query | `5.101.2` | Server state, caching, background sync |
| Reanimated | `4.1.7` | Native-thread 60fps animations |
| Moti | `0.30.0` | Declarative animation wrappers |
| AsyncStorage | `2.2.0` | Persistent key-value store |
| SecureStore | `~15.0.8` | Encrypted token storage |
| Lucide Icons | `0.525.0` | Icon library |
| React Native SVG | `15.12.1` | SVG rendering |
| Yup | `1.7.1` | Schema validation |
| date-fns | `4.4.0` | Date utilities |
| RevenueCat | `9.15.2` | In-app purchases & subscriptions |

### Key Expo Modules

| Module | Purpose |
|--------|---------|
| `expo-video` (`~3.0.16`) | Video playback (replaces `expo-av`) |
| `expo-camera` (`~17.0.10`) | Camera access for recording/livestream |
| `expo-image` (`~3.0.11`) | Optimized cached image component |
| `expo-image-picker` (`~17.0.11`) | Photo/video selection from gallery |
| `expo-haptics` (`~15.0.8`) | Haptic feedback patterns |
| `expo-notifications` (`~0.32.17`) | Push notification handling |
| `expo-linking` (`~8.0.12`) | Deep link handling |
| `expo-file-system` (`~19.0.23`) | File read/write |
| `expo-screen-orientation` (`~9.0.9`) | Orientation control |

### Build & Tooling

| Tool | Purpose |
|------|---------|
| Bun `1.3.10` | Mobile package manager and script runner |
| EAS CLI `16.31+` | Cloud and local builds for iOS & Android |
| Jest `29.7.0` (`jest-expo`) | Unit & component test runner (`65` suites) |
| Storybook `10.6.11` + Playwright `1.60.0` | Visual regression tests (`21` stories) |
| Metro Bundler | JavaScript bundler |
| Typed Routes | Type-safe navigation |
| ESLint `9.39.4` | Code linting (`--max-warnings=0`) |

## Backend

| Technology | Version | Purpose |
|-----------|---------|---------|
| Node.js | `24+` (`>=24.0.0 <27.0.0`) | Runtime (`npm` package manager) |
| Express.js | `5.3.0` | HTTP server framework (native async rejection handling) |
| Prisma | `7.10.1` | Database ORM (`44` migrations) |
| `@prisma/adapter-pg` | `7.10.1` | PostgreSQL adapter with `pg.Pool` connection pooling |
| PostgreSQL | `17` (Neon) | Relational database |
| Zod | `4.6.7` | Request/schema validation |
| Helmet | `9.0.0` | Security HTTP headers |
| Pino | `10.4.0` | Structured JSON logging |
| Sentry | `10.0.0` | Error monitoring (no native profiler binary) |
| OpenTelemetry | `1.10.0` / `0.303.0` | Distributed tracing |
| Upstash Redis / QStash | `1.34.3` / `2.13.0` | Fail-open shared cache/locks & async jobs |
| `jsonwebtoken` | `9.0.3` | JWT generation & verification |
| `bcryptjs` | `2.4.3` | Password hashing |
| Nodemailer | `11.4.0` | SMTP email delivery |
| AWS SDK v3 (`@aws-sdk/client-s3`) | `3.1066.0` | Cloudflare R2 (S3-compatible) uploads |
| `cookie-parser` | `1.4.7` | Cookie handling |
| `cors` | `2.8.6` | Allowlist-based Cross-Origin Resource Sharing |

## Infrastructure

| Service | Purpose |
|---------|---------|
| Vercel | Backend serverless deployment (root CLI deploy via `.vercelignore`) |
| Neon | Managed PostgreSQL 17 + PgBouncer (`DATABASE_URL` / `DIRECT_DATABASE_URL`) |
| Upstash Redis | Optional fail-open shared state for breakers, token locks, and nonces |
| Cloudflare R2 | S3-compatible object storage (videos, images, survey uploads) |
| Google Play Billing / RevenueCat | Subscription revenue collections & webhook verification |
| MTN MoMo API | Mobile money collections & disbursements (Uganda). Config: `server/lib/mtnConfig.mjs` |
| Airtel Money API | Mobile money collections & disbursements (Uganda). Config: `server/lib/airtelConfig.mjs` |
| SMTP | Transactional email (2FA, password reset) |

## Architecture Patterns

| Pattern | Implementation |
|---------|---------------|
| State separation | Zustand (UI) + TanStack Query (server) + SecureStore (auth) — see [ADR-0001](decisions/0001-client-state-separation-zustand-tanstack-securestore.md) |
| Optimistic updates | Zustand immediate → server confirm → rollback on error |
| Offline-first | Persisted submission & ad-event queues, flushed on reconnect |
| Ref-mirrored state | `useRef` mirrors `useState` for stable `useCallback` identities |
| IAB viewability | 50% visible for 1s (display) / 2s (video) — see [ADR-0005](decisions/0005-ad-monetization-integrity-iab-viewability-and-cross-screen-gating.md) |
| 3-phase transactions + ledger | Deduct → pay → confirm/refund + double-entry ledger — see [ADR-0004](decisions/0004-financial-integrity-three-phase-payouts-and-double-entry-ledger.md) |
| Token rotation | Refresh tokens with family-based reuse detection |
| Serverless caching | Fail-open Upstash Redis + bounded in-process TTL cache — see [ADR-0003](decisions/0003-serverless-hardening-upstash-redis-and-sse-gating.md) |

## Version Compatibility

```text
React Native 0.81 requires:
  - iOS deployment target: 15.1+
  - Android minSdk: 24 (Android 7.0+)
  - Android targetSdk: 35
  - Android compileSdk: 35
  - New Architecture: enabled
  - Hermes: default JS engine
```

## Related

- [Architecture Decision Records (MADR 4.0)](decisions/README.md)
- [System Overview](overview.md)
