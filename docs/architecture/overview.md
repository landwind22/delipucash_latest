# System Architecture

## Table of Contents

- [High-Level Architecture](#high-level-architecture)
- [Request Flow](#request-flow)
- [Real-Time Events](#real-time-events)
- [Payment Flow](#payment-flow)
- [Key Architectural Principles](#key-architectural-principles)

## High-Level Architecture

```mermaid
graph TB
    subgraph Client["Mobile App (React Native + Expo)"]
        UI["Screens & Components"]
        ZS["Zustand Stores<br/>(UI State)"]
        TQ["TanStack Query<br/>(Server State)"]
        SSE_C["SSE Client"]
    end

    subgraph API["Backend (Express 5 + Node.js 24+)"]
        MW["Middleware<br/>(Helmet, CORS, Auth, Rate Limit)"]
        CTRL["Controllers"]
        PRISMA["Prisma 7 (@prisma/adapter-pg)"]
        CACHE["TTL Cache + Upstash Redis"]
    end

    subgraph Infra["Infrastructure"]
        DB[("Neon PostgreSQL 17<br/>(+ PgBouncer)")]
        R2["Cloudflare R2<br/>(File Storage)"]
        BILLING["Google Play / RevenueCat"]
        MTN["MTN MoMo API"]
        AIRTEL["Airtel Money API"]
        SMTP["SMTP Server<br/>(Email)"]
    end

    UI --> ZS
    UI --> TQ
    TQ -->|"REST API"| MW
    SSE_C -.->|"Optional SSE (off by default)"| MW
    MW --> CTRL
    CTRL --> PRISMA
    CTRL --> CACHE
    CTRL --> R2
    CTRL --> BILLING
    CTRL --> MTN
    CTRL --> AIRTEL
    CTRL --> SMTP
    PRISMA --> DB
```

## Request Flow

Every API request follows this pipeline:

```mermaid
sequenceDiagram
    participant App as Mobile App
    participant CORS as CORS Middleware
    participant Auth as Auth Middleware
    participant Ctrl as Controller
    participant DB as Prisma → PostgreSQL
    participant Cache as Cache Layer

    App->>CORS: Request + Bearer Token
    CORS->>CORS: Validate origin
    CORS->>Auth: Pass through
    Auth->>Auth: Verify JWT, set req.user
    Auth->>Ctrl: Authenticated request
    Ctrl->>Cache: Check cache strategy
    alt Cache Hit
        Cache-->>Ctrl: Cached response
    else Cache Miss
        Ctrl->>DB: Prisma query
        DB-->>Ctrl: Result
        Ctrl->>Cache: Store result
    end
    Ctrl-->>App: JSON response
```

### Middleware Chain

```text
Request → helmet() → requestLoggerMiddleware → telemetryMiddleware → cors(corsOptions) → conditional express.json (100kb) → express.urlencoded → cookieParser → globalApiLimiter → route middleware → Controller → /api 404 → Sentry error handler → custom error handler
```

- **CORS** — Validates origin against allowlist (`server/config/corsOptions.ts`; requests with no origin are allowed)
- **conditional `express.json()`** — Parses JSON up to `100kb` (skipped on `/api/reward-questions/bulk`)
- **verifyToken** — Extracts JWT from `Authorization: Bearer <token>`, sets `req.user.id`
- **requireRole** — Optional role-based guard (`ADMIN`, `MODERATOR`)
- **optionalAuth** — Same as verifyToken but continues as anonymous on failure

## Real-Time Events

> **Serverless default:** SSE and PostgreSQL `LISTEN/NOTIFY` are gated behind `REALTIME_SSE_ENABLED` (default `false` on Vercel serverless; see [ADR-0003](decisions/0003-serverless-hardening-upstash-redis-and-sse-gating.md)). Clients use Expo Push + TanStack Query polling by default.

When enabled on a long-running host, Server-Sent Events (SSE) deliver real-time updates:

```mermaid
sequenceDiagram
    participant App as Mobile App
    participant SSE as SSE Endpoint
    participant EB as Event Bus
    participant DB as SSEEvent Table
    participant Ctrl as Controller

    App->>SSE: GET /api/sse/stream (JWT)
    Note over SSE: Opens persistent connection

    loop Every 30s (or 3s fallback without pgNotify)
        SSE->>DB: Poll for new events
        DB-->>SSE: New events (if any)
        SSE-->>App: event: type\ndata: payload
    end

    loop Every 15 seconds
        SSE-->>App: :heartbeat <timestamp>
    end

    Note over Ctrl: User action triggers event
    Ctrl->>EB: publishEvent(userId, type, payload)
    EB->>DB: Insert SSEEvent
    Note over DB: 60-minute cleanup TTL

    SSE->>DB: Next poll picks up event
    SSE-->>App: event: notification.new\ndata: {...}

    Note over SSE: Auto-close after 25s (Vercel limit)
    App->>SSE: Reconnect with Last-Event-ID
```

### Event Types

| Event | Trigger | Payload |
|-------|---------|---------|
| `notification.new` | New notification created | `{ id, title, body, type }` |
| `payment.status` | Payment status updated | `{ paymentId, status, reference }` |
| `transaction.new` | Reward/payout transaction created | `{ id, amount, type, status }` |
| `transaction.statusUpdate` | Reward/payout transaction updated | `{ id, status, reference }` |

## Payment Flow

### Provider Architecture

Each provider has a dedicated config module. The payment controller is a thin orchestrator:

```text
server/lib/
├── mtnConfig.mjs        # MTN: token, phone formatter, headers, amount conversion
│                         # Shared exports: tokenCache, EXPIRY_BUFFER_MS, isSandbox
└── airtelConfig.mjs     # Airtel: token, phone formatter, headers, status classification
                          # Imports shared cache from mtnConfig.mjs

server/controllers/
├── paymentController.mjs          # Imports from BOTH config modules
└── surveyPaymentController.mjs    # Delegates provider calls through paymentController.mjs
```

### Collection Flow (Subscriptions)

```mermaid
sequenceDiagram
    participant App as Mobile App
    participant API as API Server
    participant Provider as MTN/Airtel API
    participant DB as PostgreSQL

    App->>API: POST /api/survey-payments/initiate (JWT)
    API->>API: Validate phone + check concurrent guard
    API->>DB: Create Payment (PENDING, featureType, idempotencyKey)
    API->>Provider: Request-to-Pay / Collection
    Provider-->>API: 202 Accepted
    API-->>App: { paymentId, status: PENDING }

    loop Client polls every 3s (5min timeout)
        App->>API: GET /api/survey-payments/:paymentId/status (JWT)
        API->>Provider: Re-query if PENDING >30s
        API->>DB: Update status if changed
        API-->>App: { status }
    end

    Note over Provider: Async callback (production)
    Provider->>API: POST /api/payments/callback (HMAC-SHA256)
    API->>API: Verify signature + replay protection
    API->>Provider: Re-query to confirm
    API->>DB: Update Payment status
```

### Disbursement Flow (Reward Payouts)

The 3-phase transaction pattern ensures atomicity for reward redemptions:

```mermaid
sequenceDiagram
    participant App as Mobile App
    participant API as API Server
    participant DB as PostgreSQL
    participant Pay as MTN/Airtel API

    App->>API: POST /api/rewards/redeem (JWT)
    Note over API: Phase 1: Validate, Hold Ledger & Deduct (Transaction)

    API->>DB: BEGIN TRANSACTION
    API->>DB: Check user.points >= required
    API->>DB: Deduct points atomically + recordWithdrawalHold
    API->>DB: Create RewardRedemption (PENDING)
    API->>DB: COMMIT

    alt Async QStash queue enabled
        API-->>App: 202 { status: PENDING, provider, pointsDeducted, cashValue }
    else Inline execution
        Note over API: Phase 2: Call Payment Provider (Outside TX)
        API->>Pay: processMtnPayment / processAirtelPayment
        Pay-->>API: { success, reference }

        Note over API: Phase 3: Finalize (Transaction)
        API->>DB: BEGIN TRANSACTION
        alt Payment Succeeded
            API->>DB: Update RewardRedemption → SUCCESSFUL + recordWithdrawalSettlement
        else Definite Failure
            API->>DB: Update RewardRedemption → FAILED + refund + recordWithdrawalRelease
        else Ambiguous Network Error
            API->>DB: Leave PENDING for reconciliation sweep
        end
        API->>DB: COMMIT
        API-->>App: { success, status, provider, pointsDeducted, cashValue, transactionRef }
    end
```

### Why 3 Phases?

1. **Phase 1 (Transaction):** Points deducted atomically — prevents double-spending
2. **Phase 2 (No Transaction):** Payment API call outside DB transaction — avoids long-held locks during external network calls
3. **Phase 3 (Transaction):** Final status + refund on failure — guarantees consistency

### Security Measures

- **Route auth:** Payment/reward routes require JWT; `POST /api/payments/disburse` and `PUT /api/payments/payments/:paymentId/status` require `ADMIN`; user-initiated `POST /api/payments/withdraw` and `POST /api/rewards/redeem` allow any authenticated user with device attestation; `POST /api/payments/callback` uses HMAC instead of JWT
- **Callback auth:** HMAC-SHA256 with 5-minute replay window (no JWT)
- **State guard:** SUCCESSFUL payments cannot be reverted
- **Phone validation:** Both formatters throw on invalid MSISDN before any API call
- **Token caching:** Per-product OAuth tokens with 10-min expiry buffer + thundering herd guard
- **Idempotency:** Client-generated UUID stored with composite `@@unique([userId, idempotencyKey])` on `Payment` and `RewardRedemption`

## Key Architectural Principles

### State Separation

```text
┌─────────────────────────────────────────────┐
│                  Mobile App                  │
├──────────────┬──────────────┬───────────────┤
│   Zustand    │ TanStack     │  SecureStore   │
│   (UI State) │ Query        │  (Auth Tokens) │
│              │ (Server      │                │
│  Tabs, forms │  State)      │  accessToken   │
│  drafts, UI  │              │  refreshToken  │
│  preferences │  API data,   │                │
│              │  cache,      │  AsyncStorage   │
│  Persisted   │  background  │  (Preferences)  │
│  to          │  refetch     │                │
│  AsyncStorage│              │                │
└──────────────┴──────────────┴───────────────┘
```

### Optimistic Updates

Mutations update Zustand stores immediately, then sync with the server. On server failure, the optimistic state is rolled back:

```text
User taps Like → Zustand toggleLike() → UI updates instantly
                → likeVideoMutate() → Server request
                     ├─ onSuccess: confirmed
                     └─ onError: toggleLike() rollback
```

### Offline-First

Critical operations (reward submissions, uploads) are queued when offline:

```text
User submits answer → Online? → Yes → API call
                              → No  → addPendingSubmission()
                                       ↓
                              Network restored → useOfflineQueueProcessor
                                                 flushes queue
```

### Denormalized Counters

High-read fields use denormalized counters maintained via Prisma `$transaction`:

```text
Video.likes     — incremented/decremented on like/unlike
Video.views     — incremented on view
Video.commentsCount — incremented on comment create
RewardQuestion.winnersCount — incremented on winner allocation
```

This avoids expensive `COUNT(*)` queries on every read.

## Architecture Decisions

All significant architectural decisions and their automated confirmation checks live in [Architecture Decision Records (MADR 4.0)](decisions/README.md).
