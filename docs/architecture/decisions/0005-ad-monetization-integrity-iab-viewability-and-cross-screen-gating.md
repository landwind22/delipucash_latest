---
status: accepted
date: 2026-12-28
decision-makers:
  - Engineering team
consulted: []
informed: []
---

# ADR-0005: Ad Monetization Integrity, IAB Viewability, and Cross-Screen Gating

## Context and Problem Statement

DelipuCash runs a custom server-driven ad platform (no third-party AdMob SDK). Earlier audits revealed race conditions in budget spending, unauthenticated or unvalidated tracking routes, lost offline billable events, duplicate impressions, premium users occasionally seeing cached ads, unsafe CTA URL opening, and inconsistent sponsored disclosures across feed/video/survey screens.

## Decision Drivers

* Race-free budget ceilings and servable-only enforcement on billable ad events
* Idempotent offline-resilient tracking without double-counting impressions or clicks
* Alignment with IAB/MRC mobile in-app viewability (50% visible for ≥1s display / ≥2s video)
* Consistent ad-free gating, persistent user dismissal/block preferences, safe URL validation, and WCAG 2.2 AA disclosures

## Considered Options

* Best-effort client fire-and-forget tracking with per-screen ad filtering
* Atomic server-side event guards + `eventId`-idempotent offline queue with generation guards + shared `filterDisplayableAds` eligibility gate + IAB dwell tracking + strict `http:`/`https:` URL helper
* Replace custom ads system with a third-party ad network SDK

## Decision Outcome

Chosen option: "Atomic server-side event guards + `eventId`-idempotent offline queue with generation guards + shared `filterDisplayableAds` eligibility gate + IAB dwell tracking + strict `http:`/`https:` URL helper", because it preserves first-party advertiser campaigns and budgets while closing revenue, security, UX, and compliance gaps.

### Pros and Cons of the Options

#### Best-effort tracking + per-screen filtering

* Good, because requires minimal shared helpers.
* Bad, because overspends campaign budgets, loses offline billable events, leaks cached ads to premium users, and drifts across screens.

#### Hardened first-party ad engine + shared eligibility gate

* Good, because `server/controllers/AdController.mjs` enforces atomic `updateMany` budget/servable guards, `isValidAdIdParam` (≤128 chars), strict `type`/`placement`/`dailyBudgetLimit <= totalBudget` validation, and `eventId` dedup.
* Good, because `AdEventQueueStore.ts` + `useAdEventQueueProcessor.ts` persist failed events with 24h TTL and `generation` guards preventing post-logout leaks.
* Good, because `filterDisplayableAds` in `AdUIStore.ts` gates `shouldShowAds`, dismissals, and blocked advertisers even against cached query data, and `utils/adUrl.ts` restricts CTAs to `http:`/`https:` hostnames checked via `Linking.canOpenURL`.
* Bad, because custom viewability timers and exposure snapshots require thorough cross-screen regression tests.

#### Third-party ad SDK replacement

* Good, because offloads viewability and billing to an external SDK.
* Bad, because breaks direct local advertiser self-serve campaigns, adds native SDK bloat, and removes first-party revenue control.

## Consequences

* Good, because campaign budgets cannot overspend concurrently and duplicate `eventId` replays count at most once.
* Good, because sponsored slots render FTC-clear disclosures, >=44–48dp controls, and zero fake engagement metadata.
* Bad, because `ScrollView` / below-the-fold slots using `AdPlacementWrapper` still rely on mount timers until per-slot viewport measurement is added (feed and video screens already enforce dwell timers).
* Neutral, because legacy `services/adHooks.ts` and `store/AdStore.ts` were deleted to maintain a single ad hook/store path.

## Confirmation

* `server/test/adSecurity.test.js` and `server/test/adIntegrity.test.js` verify atomic budget ceilings, ownership, validation, and `eventId` idempotency.
* `DelipuCash/__tests__/adEventQueue.test.tsx`, `DelipuCash/__tests__/ui/adImpressionTracker.test.tsx`, `DelipuCash/__tests__/adEngineAndRegistration.test.tsx`, and `DelipuCash/__tests__/adDisplayAndIntegration.test.tsx` verify queue replay, generation guards, registration, display components, and cross-screen gating.
* Live probes on `https://delipucash-latest.vercel.app` confirm `GET /api/ads/all?type=INVALID_TYPE` → `400` and oversized `adId` → `400`.

## More Information

* Delivered in PR `#1` (`eb6d231`) and PR `#2` (`375cca5`).
* Related source: [AdController.mjs](../../../server/controllers/AdController.mjs), [AdEventQueueStore.ts](../../../DelipuCash/store/AdEventQueueStore.ts), [useAdEventQueueProcessor.ts](../../../DelipuCash/hooks/useAdEventQueueProcessor.ts), [AdUIStore.ts](../../../DelipuCash/store/AdUIStore.ts), [adUrl.ts](../../../DelipuCash/utils/adUrl.ts).
* See [Change & Audit Log](../../changelog.md).
