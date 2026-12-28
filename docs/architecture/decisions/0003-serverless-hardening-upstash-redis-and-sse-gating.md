---
status: accepted
date: 2026-05-15
decision-makers:
  - Engineering team
consulted: []
informed: []
---

# ADR-0003: Serverless Hardening with Upstash Redis and SSE Gating

## Context and Problem Statement

Running long-lived PostgreSQL `LISTEN/NOTIFY` SSE connections inside Vercel Serverless Functions opens a dedicated direct database connection per warm instance and forces 25-second reconnect storms under the 60-second `maxDuration` cap. Separately, per-instance OAuth token caches, circuit breakers, and replay-protection nonces cannot coordinate across serverless instances, and Prisma Accelerate `cacheStrategy` became a silent no-op under the `@prisma/adapter-pg` driver adapter.

## Decision Drivers

* Prevent connection exhaustion on Neon PostgreSQL from serverless concurrency
* Keep backend stateless and fail-open when optional cache/coordination services are unavailable
* Restore effective read caching for high-traffic feed endpoints within signed-URL lifetimes
* Maintain Express 5 compatibility and strict runtime validation without legacy error wrappers

## Considered Options

* Keep SSE enabled by default on Vercel serverless and rely on per-instance memory maps
* Gate SSE/`LISTEN-NOTIFY` behind `REALTIME_SSE_ENABLED` (default `false`), adopt fail-open Upstash Redis for shared coordination, and use bounded in-process TTL caches (`server/lib/memoryCache.mjs`)
* Move the entire backend off Vercel onto a persistent container host immediately

## Decision Outcome

Chosen option: "Gate SSE/`LISTEN-NOTIFY` behind `REALTIME_SSE_ENABLED` (default `false`), adopt fail-open Upstash Redis for shared coordination, and use bounded in-process TTL caches (`server/lib/memoryCache.mjs`)", because it eliminates serverless connection storms and restores caching without introducing mandatory infrastructure or rewriting hosting.

### Pros and Cons of the Options

#### Keep SSE enabled on Vercel

* Good, because clients receive push-like streams without polling.
* Bad, because exhausts direct DB connections and repeatedly hits the 60s function timeout.

#### Gated SSE + fail-open Upstash Redis + in-process TTL cache

* Good, because `REALTIME_SSE_ENABLED` defaults to `false` (`server/lib/realtimeFlag.mjs`), relying on Expo Push + TanStack Query polling.
* Good, because `server/lib/redis.mjs` shares circuit-breaker state, OAuth token locks, and Play Integrity nonces when configured, falling back safely to in-memory state when absent.
* Good, because `server/lib/memoryCache.mjs` applies bounded TTL/LRU caching shorter than 24-hour signed R2 URL expiry.
* Bad, because cache invalidation in `memoryCache.mjs` is per-instance until a cross-instance invalidation layer is added.

#### Migrate off Vercel immediately

* Good, because supports long-lived sockets natively.
* Bad, because adds container ops, TLS, scaling, and deployment overhead disproportionate to current traffic.

## Consequences

* Good, because serverless instances stay fast and never hold idle `LISTEN/NOTIFY` connections in production.
* Good, because Express `5.3.0` handles async rejections natively without `express-async-handler`.
* Bad, because `memoryCache.mjs` entries can remain stale on sibling warm instances up to the endpoint TTL (90s–5min).
* Neutral, because dedicated long-running hosts can still opt into SSE by setting `REALTIME_SSE_ENABLED=true`.

## Confirmation

* `server/test/memoryCache.test.js` validates TTL expiration, capacity eviction, and helper bounds.
* `server/test/circuitBreaker.test.js` validates breaker transitions and recovery behavior.
* `cd server && npm test` executes all `33` server test files (`257` tests) on Node.js 24+.

## More Information

* Detailed analysis: [Serverless Hardening](../../backend/serverless-hardening.md) and [Real-time (SSE)](../../backend/realtime.md).
* Related source: [server/lib/realtimeFlag.mjs](../../../server/lib/realtimeFlag.mjs), [server/lib/redis.mjs](../../../server/lib/redis.mjs), [server/lib/memoryCache.mjs](../../../server/lib/memoryCache.mjs), [server/app.mjs](../../../server/app.mjs).
* Builds on [ADR-0002](0002-neon-postgres-and-vercel-cli-server-deployment.md).
