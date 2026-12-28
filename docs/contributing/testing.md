# Testing Guide

Testing setup, commands, and manual verification checklists for DelipuCash.

## Backend Testing (`server/`)

The backend uses the **Node.js built-in test runner** (`node:test`) with `npm` on Node.js 24+ (`>=24.0.0 <27.0.0`):

```bash
cd server
npm run lint
npm run typecheck
npm test
```

* Location: `server/test/` (`33` test files, `257` tests covering auth, security, ads, videos, surveys, financial integrity, double-entry ledger, payout queue, Google Play Billing, support, telemetry, and OpenAPI).
* Tests run with `DOTENV_CONFIG_PATH=/dev/null NODE_ENV=test` and mock external DB/network dependencies.

## Frontend Testing (`DelipuCash/`)

The mobile app uses **Jest (`jest-expo`) + React Native Testing Library** via Bun (`1.3.10`), plus **Storybook + Playwright** visual regression testing:

```bash
cd DelipuCash
bunx tsc --noEmit
bun run lint
bun run test:ci
bun run test:visual
```

* Unit/component/perf tests: `DelipuCash/__tests__/` (`65` suites, `595` tests, `9` snapshots).
* `bun run lint` enforces `--max-warnings=0`.
* `bun run test:visual` builds Storybook (`storybook-static`) and runs Playwright pixel diffs across `21` component stories (advisory in CI via `continue-on-error: true`).

## Manual Smoke Checklists

### Server Production Probes

- `GET /api/health` → `200` (`status: "OK"`)
- `GET /api/health/ready` → `200` (`status: "READY"`, `database.status: "healthy"`)
- `GET /api/ads/all?limit=5` → `200`
- `GET /api/ads/all?type=INVALID_TYPE` → `400`

### Mobile Regression Areas

- Auth (signup, login, token refresh, 2FA OTP, sign-out store/cache reset)
- Questions & Surveys (feed tabs, search, submit response, draft recovery, offline queue)
- Videos (playback, view recording on `play_3s`, likes/bookmarks, overlays silence feed)
- Ads (premium/ad-free gating, dismissal persistence, safe `http:`/`https:` CTA links, FTC disclosure)
- Payments & Billing (MTN/Airtel redemption, Google Play Billing & RevenueCat restore flow)
- Accessibility (WCAG 2.2 AA contrast, 44–48dp touch targets, screen-reader roles/labels, reduced motion)

## Related

- [Contributing Guide](README.md)
- [Architecture Decision Records (MADR 4.0)](../architecture/decisions/README.md)
- [API Reference](../backend/api-reference.md)
