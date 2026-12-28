---
status: accepted
date: 2026-01-15
decision-makers:
  - Engineering team
consulted: []
informed: []
---

# ADR-0001: Client State Separation (Zustand, TanStack Query, SecureStore)

## Context and Problem Statement

The Expo mobile client manages three fundamentally different classes of state: ephemeral or persisted UI state (tab selection, drafts, sheet visibility, ad dismissals), remote server state (feeds, balances, analytics, cache invalidation), and sensitive authentication credentials (JWT access and refresh tokens). Mixing these into a single store creates stale-data bugs, security exposure on unencrypted storage, and leaky session state across account switches.

## Decision Drivers

* Clear separation between client UI state and server-owned canonical data
* Encrypted persistence for auth tokens on iOS and Android
* Predictable cache invalidation and sign-out teardown across account switches
* Minimal store boilerplate and selective subscriptions to limit re-renders

## Considered Options

* Single global Zustand store handling UI state, API caching, and auth tokens
* Three-layer separation: Zustand 5 (UI), TanStack Query v5 (server), and `expo-secure-store` (tokens)
* Redux Toolkit with RTK Query and encrypted storage adapter

## Decision Outcome

Chosen option: "Three-layer separation: Zustand 5 (UI), TanStack Query v5 (server), and `expo-secure-store` (tokens)", because each concern maps to a purpose-built tool with minimal boilerplate and explicit lifecycle boundaries on sign-out.

### Pros and Cons of the Options

#### Single global Zustand store

* Good, because developers learn one API.
* Bad, because manual cache invalidation, deduplication, and retries re-implement TanStack Query poorly.
* Bad, because storing JWTs alongside AsyncStorage UI preferences weakens credential isolation.

#### Three-layer separation (Zustand + TanStack Query + SecureStore)

* Good, because TanStack Query owns fetching, deduplication, retries, and invalidation.
* Good, because Zustand holds lightweight UI state (`20` focused stores under `DelipuCash/store/`).
* Good, because tokens stay in encrypted `expo-secure-store` rather than AsyncStorage.
* Bad, because contributors must know which layer owns a piece of state and coordinate optimistic UI mirrors with cache invalidation.

#### Redux Toolkit + RTK Query

* Good, because strong conventions and middleware tooling exist.
* Bad, because higher boilerplate overhead for a small team already using Expo Router and TanStack Query.

## Consequences

* Good, because UI glitches stay decoupled from server cache state and offline queues remain small and explicit.
* Good, because sign-out and passive logout clear TanStack Query cache, Zustand stores, and SecureStore tokens through one unified path.
* Bad, because dual-source pitfalls (for example, optimistic IDs vs server cache) require explicit cleanup tests.
* Neutral, because `20` modular Zustand stores exist under `DelipuCash/store/`, exported via barrel selectors.

## Confirmation

* `DelipuCash/__tests__/authSignOutCleanup.test.tsx` confirms unified sign-out clears client stores and caches.
* `DelipuCash/__tests__/adEventQueue.test.tsx` confirms persisted offline event queues stay decoupled from server query state.
* `cd DelipuCash && bunx tsc --noEmit` and `bun run lint` (`--max-warnings=0`) enforce strict typing and selector hygiene.

## More Information

* Promoted from the original inline example in [adr-template.md](adr-template.md).
* See [Frontend State Management](../../frontend/state-management.md) and [System Overview](../overview.md).
