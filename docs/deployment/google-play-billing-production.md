# Google Play Billing Production Setup

Complete step-by-step runbook to enable live **Google Play Billing** subscriptions and one-time purchases for DelipuCash (`com.ionatec.DelipuCash`) using **RevenueCat**, server-side Google Play Developer API v3 verification, and Pub/Sub Real-Time Developer Notifications (RTDN).

## Architecture & Compliance Summary

| Layer | Responsibility | Key Files / Endpoints |
|-------|---------------|-----------------------|
| Mobile App (Android / iOS) | RevenueCat SDK (`react-native-purchases`) checkout, offerings, restore, and manage-subscription links. `EXPO_PUBLIC_ENABLE_DIRECT_MOMO="false"` on Play Store AAB builds. | [purchasesService.ts](../../DelipuCash/services/purchasesService.ts), [billingConfig.ts](../../DelipuCash/utils/billingConfig.ts), [InlinePremiumSection.tsx](../../DelipuCash/components/payment/InlinePremiumSection.tsx), [subscription.tsx](../../DelipuCash/app/subscription.tsx), [video-subscription.tsx](../../DelipuCash/app/video-subscription.tsx) |
| Backend API (`server/`) | Authoritative verification via Play Developer API (`subscriptionsv2.get`, `products.get`), auto-acknowledgement, RevenueCat REST sync, RTDN Pub/Sub OIDC verification, RevenueCat webhooks, and 15% net revenue reporting. | [billingRoutes.mjs](../../server/routes/billingRoutes.mjs), [billingController.mjs](../../server/controllers/billingController.mjs), [googlePlayBilling.mjs](../../server/lib/googlePlayBilling.mjs), [billingCatalog.mjs](../../server/lib/billingCatalog.mjs) |
| Payouts (Separate Rail) | Reward cash redemptions and disbursements run exclusively through **Flutterwave v3 Transfers** (`POST /v3/transfers`), keeping Google Play Billing as the sole collection rail for digital subscriptions on Play Store builds. | [flutterwaveConfig.mjs](../../server/lib/flutterwaveConfig.mjs), [disbursementSettlement.mjs](../../server/lib/disbursementSettlement.mjs) |

---

## Phase 1 — Google Play Console Prerequisites

1. **Payments & Merchant Profile**
   - Open **Google Play Console → Setup → Payments profile** and link a verified merchant account (bank payout details + tax information).
   - Enroll in Google Play's **15% Reduced Service Fee Program** (**Setup → Service fee**). [billingCatalog.mjs](../../server/lib/billingCatalog.mjs) models `GOOGLE_PLAY_FEE_RATE = 0.15` for `/admin-revenue` net collection reporting.

2. **Upload Initial Signed AAB to Internal Testing**
   - Google Play Console blocks product/subscription creation until at least one bundle containing the `com.android.vending.BILLING` permission (auto-merged by `react-native-purchases`) is uploaded for package **`com.ionatec.DelipuCash`**.
   - **Package rename note**: Renaming from the prior package ID to `com.ionatec.DelipuCash` requires creating the app entry in Play Console under `com.ionatec.DelipuCash` and generating a clean EAS Android keystore / signing credentials for that application ID before uploading.
   - Build and upload the initial AAB (draft or Internal Testing release is sufficient — public review is not required yet):
     ```bash
     cd DelipuCash
     eas build --platform android --profile production
     ```
   - Upload the generated `.aab` under **Testing → Internal testing**.

3. **Configure License Testers**
   - Open **Setup → License testing**.
   - Add every tester Gmail account and set **License response** to **`RESPOND_NORMALLY`**.

---

## Phase 2 — Create Products in Google Play Console

Under **Monetize → Products**, create the exact product IDs expected by [billingCatalog.mjs](../../server/lib/billingCatalog.mjs) and [purchasesService.ts](../../DelipuCash/services/purchasesService.ts). The backend automatically strips `:basePlanId` suffixes when resolving product IDs.

> [!IMPORTANT]
> Google Play's minimum **auto-renewing** billing period is **1 week**. Configure `survey_subscription_daily` and `video_premium_daily` as **1-day Prepaid base plans** (not auto-renewing). For plans shorter than 1 week, Google Play enforces an acknowledgment deadline of half the plan duration (**12 hours** for 1-day plans); RevenueCat and `acknowledgePlaySubscription()` acknowledge purchases automatically upon verification.

### Subscriptions (`Monetize → Subscriptions`)

| Product ID | Feature | Base Plan Type & Period | Fallback Price (UGX) |
|------------|---------|-------------------------|----------------------|
| `survey_subscription_daily` | `SURVEY` | **Prepaid** — 1 day | 500 |
| `survey_subscription_weekly` | `SURVEY` | Auto-renewing — 1 week | 1,500 |
| `survey_subscription_monthly` | `SURVEY` | Auto-renewing — 1 month | 5,000 |
| `survey_subscription_quarterly` | `SURVEY` | Auto-renewing — 3 months | 12,000 |
| `survey_subscription_half_yearly` | `SURVEY` | Auto-renewing — 6 months | 22,000 |
| `survey_subscription_yearly` | `SURVEY` | Auto-renewing — 1 year | 40,000 |
| `video_premium_daily` | `VIDEO` | **Prepaid** — 1 day | 500 |
| `video_premium_weekly` | `VIDEO` | Auto-renewing — 1 week | 1,000 |
| `video_premium_monthly` | `VIDEO` | Auto-renewing — 1 month | 3,500 |
| `video_premium_quarterly` | `VIDEO` | Auto-renewing — 3 months | 9,000 |
| `video_premium_half_yearly` | `VIDEO` | Auto-renewing — 6 months | 16,000 |
| `video_premium_yearly` | `VIDEO` | Auto-renewing — 1 year | 28,000 |

### One-Time In-App Products (`Monetize → In-app products`)

| Product ID | Feature | Type | Fallback Price (UGX) |
|------------|---------|------|----------------------|
| `survey_single_access` | `SURVEY` | Non-renewing / once | 500 |
| `survey_lifetime_access` | `SURVEY` | Lifetime access | 100,000 |
| `video_upload_single` | `VIDEO` | Single extended upload | 500 |
| `video_livestream_extended` | `VIDEO` | Single extended livestream | 500 |
| `video_premium_lifetime` | `VIDEO` | Lifetime access | 70,000 |

Activate every base plan and product you expose in RevenueCat offerings. Any plan omitted from RevenueCat offerings will simply not be shown in the app.

---

## Phase 3 — Google Cloud APIs, Service Accounts & Play RTDN

1. **Enable Required APIs** in the Google Cloud project linked to your Play Console account:
   - **Google Play Android Developer API** (`androidpublisher.googleapis.com`)
   - **Cloud Pub/Sub API** (`pubsub.googleapis.com`)
   - **Google Play Integrity API** (`playintegrity.googleapis.com`) — required so Play-installed Android clients pass cash redemption attestation on `POST /api/rewards/redeem`.

2. **Create Play Billing Service Account** (shared by RevenueCat and `server/`):
   - Open **Google Cloud → IAM & Admin → Service Accounts** and create e.g. `delipucash-play-billing@<project>.iam.gserviceaccount.com`.
   - Generate and download a **JSON key** (keep out of git; minify to one line for Vercel env vars).
   - Open **Google Play Console → Users and permissions → Invite new users**, invite that service account email, and grant these **App permissions** on `com.ionatec.DelipuCash`:
     - **View app information and download bulk reports (read-only)**
     - **View financial data, orders, and cancellation survey responses**
     - **Manage orders and subscriptions**
   - Permission propagation can take up to 24 hours (editing and saving any product description often accelerates propagation).

3. **Configure Real-Time Developer Notifications (Pub/Sub Push)**:
   - In **Google Cloud → Pub/Sub → Topics**, create a topic (e.g. `delipucash-play-rtdn`).
   - On that topic, grant **`google-play-developer-notifications@system.gserviceaccount.com`** the **Pub/Sub Publisher** IAM role.
   - Create a **Push Subscription** on that topic:
     - **Endpoint URL**: `https://delipucash-latest.vercel.app/api/billing/webhooks/google-play`
     - Enable **Authentication** using a dedicated push service account (e.g. `delipucash-pubsub-push@<project>.iam.gserviceaccount.com`).
     - **Audience**: `https://delipucash-latest.vercel.app/api/billing/webhooks/google-play`
   - In **Google Play Console → Monetize → Monetization setup → Real-time developer notifications**, enter `projects/<project-id>/topics/delipucash-play-rtdn` and save.

---

## Phase 4 — RevenueCat Dashboard Setup

1. Create a project at [app.revenuecat.com](https://app.revenuecat.com) and add an **Android (Play Store)** app with package name **`com.ionatec.DelipuCash`**.
2. Upload the **Play Billing Service Account JSON** from Phase 3 and confirm the credential checks turn green (*Valid credentials* and *In-app products*).
3. Under **Products**, click **Import from Store** to import your active Google Play products.
4. Create **Entitlements** (exact identifiers from [purchasesService.ts](../../DelipuCash/services/purchasesService.ts) and [billingCatalog.mjs](../../server/lib/billingCatalog.mjs)):
   - `survey_creator` — attach all `survey_*` products
   - `video_premium` — attach all `video_*` products
   - *(Optional)* `premium` — attach any all-access bundle unlocking both `SURVEY` and `VIDEO`
5. Create **Offerings** (exact identifiers read by [InlinePremiumSection.tsx](../../DelipuCash/components/payment/InlinePremiumSection.tsx)):
   - **`survey_premium`** (mark as **Current** default offering) — attach Survey packages
   - **`video_premium`** — attach Video packages
6. Configure the **RevenueCat Webhook** (**Project Settings → Integrations → Webhooks**):
   - **Webhook URL**: `https://delipucash-latest.vercel.app/api/billing/webhooks/revenuecat`
   - **Authorization header**: `Bearer <REVENUECAT_WEBHOOK_AUTH_TOKEN>` (use the 32-byte hex token stored in `server/.env` and Vercel)
   - **Environment**: Production and Sandbox (or Production only after testing)
   - *(Optional)* Enable HMAC signing and store the secret in `REVENUECAT_WEBHOOK_SECRET`.
7. Copy two API keys from **Project Settings → API Keys**:
   - **Public Android SDK key** (`goog_...`) → mobile builds (`EXPO_PUBLIC_REVENUECAT_ANDROID_KEY`)
   - **Secret API key v1** (`sk_...`) → backend only (`REVENUECAT_SECRET_API_KEY`; never bundle into mobile app)

---

## Phase 5 — Environment Variables & Deploy

### Backend Variables (`server/.env` locally and Vercel Production / Preview / Development)

| Variable | Value / Source | Required |
|----------|----------------|----------|
| `ENABLE_DIRECT_MOMO_COLLECTIONS` | `false` | Yes (Play Store compliance) |
| `GOOGLE_PLAY_PACKAGE_NAME` | `com.ionatec.DelipuCash` | Yes |
| `GOOGLE_PLAY_URL` | `https://play.google.com/store/apps/details?id=com.ionatec.DelipuCash` | Recommended |
| `GOOGLE_PLAY_PUBSUB_AUDIENCE` | `https://delipucash-latest.vercel.app/api/billing/webhooks/google-play` | Yes (RTDN) |
| `GOOGLE_PLAY_PUBSUB_SERVICE_ACCOUNT_EMAIL` | `<pubsub-push-sa>@<project>.iam.gserviceaccount.com` | Yes (RTDN) |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Single-line minified JSON from Phase 3 | Yes |
| `REVENUECAT_SECRET_API_KEY` | `sk_...` from Phase 4 | Yes |
| `REVENUECAT_WEBHOOK_AUTH_TOKEN` | 32-byte hex secret matching RevenueCat Authorization header | Yes |
| `REVENUECAT_WEBHOOK_SECRET` | Optional RevenueCat HMAC signing secret | Optional |
| `PLAY_INTEGRITY_PACKAGE_NAME` | `com.ionatec.DelipuCash` | Yes (Android payouts) |
| `GOOGLE_APPLICATION_CREDENTIALS_JSON` | Single-line SA JSON with Play Integrity access | Yes (Play Integrity) |

Add secrets to Vercel without committing them (pipe values via stdin):

```bash
# Run from the linked Vercel project directory
vercel env add GOOGLE_PLAY_PACKAGE_NAME production
vercel env add GOOGLE_PLAY_PUBSUB_AUDIENCE production
vercel env add GOOGLE_PLAY_PUBSUB_SERVICE_ACCOUNT_EMAIL production
vercel env add GOOGLE_PLAY_SERVICE_ACCOUNT_JSON production
vercel env add REVENUECAT_SECRET_API_KEY production
vercel env add REVENUECAT_WEBHOOK_AUTH_TOKEN production
vercel env add ENABLE_DIRECT_MOMO_COLLECTIONS production
```

Deploy from the repository root (so root `.vercelignore` scopes the upload to `server/`):

```bash
vercel deploy --prod --yes
```

### Mobile Variables (`DelipuCash/.env` locally and EAS Environments)

| Variable | Value / Source | Notes |
|----------|----------------|-------|
| `EXPO_PUBLIC_API_URL` | `https://delipucash-latest.vercel.app` | Backend API base URL |
| `EXPO_PUBLIC_ENABLE_DIRECT_MOMO` | `false` | Must remain `false` for Play Store AAB builds |
| `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` | `goog_...` from Phase 4 | Public Android SDK key |
| `EXPO_PUBLIC_REVENUECAT_IOS_KEY` | `appl_...` | Public iOS SDK key (when shipping iOS) |
| `EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER` | Numeric GCP project number | Used by Play Integrity on Android (`deviceAttestation.ts`) |

Set the Android SDK key on EAS and rebuild the signed AAB:

```bash
cd DelipuCash
eas env:create --name EXPO_PUBLIC_REVENUECAT_ANDROID_KEY --value "goog_..." --environment production --visibility plaintext
eas build --platform android --profile production
```

Upload the rebuilt `.aab` to **Google Play Console → Testing → Internal testing**.

---

## Phase 6 — End-to-End Verification & Production Launch

1. **Backend Provider Readiness**
   - Call `GET https://delipucash-latest.vercel.app/api/billing/status` with a valid Bearer JWT and verify:
     ```json
     "manageUrl": "https://play.google.com/store/account/subscriptions?package=com.ionatec.DelipuCash",
     "providersConfigured": { "revenueCat": true, "googlePlay": true }
     ```

2. **Webhook Verification**
   - **RevenueCat**: Click **Send Test Event** in **Integrations → Webhooks** → expect `HTTP 200 {"received":true,"test":true}`.
   - **Google Play RTDN**: Click **Send test notification** in **Monetization setup** → expect `HTTP 200` on `/api/billing/webhooks/google-play`.

3. **Real-Device Internal Testing Purchase Suite**
   - Install via the Play Store **Internal testing opt-in link** on a physical Android device signed in as a **License Tester** (sideloaded APKs and emulators cannot reliably execute Play Billing sandbox transactions).
   - Open `/subscription` and `/video-subscription`, complete test purchases using **Test card, always approves**:
     - Survey and Video entitlements unlock immediately.
     - Receipts display `provider: "GOOGLE_PLAY"` in `/subscription` and `/admin-revenue` (with 15% store fee deduction).
     - **Restore Purchases** and **Manage in Google Play** deep link (`?package=com.ionatec.DelipuCash`) work as expected.
     - Let a 5-minute sandbox renewal expire or cancel/refund in Play Console → verify RTDN/RevenueCat webhooks transition `surveysubscriptionStatus` / `videoSubscriptionStatus` back to `INACTIVE`.

4. **Store Compliance & Promotion**
   - Complete Google Play **Data Safety** declarations (include purchase history / financial info).
   - Confirm the account deletion page (`https://delipucash-latest.vercel.app/delete-account`) and subscription pricing/cancellation disclosures are published.
   - Promote the verified AAB from Internal/Closed Testing to **Production**.

---

## Related Documentation

- [Environment Variables](environment-variables.md)
- [Frontend Deployment (EAS)](frontend-eas.md)
- [Backend Deployment (Vercel CLI)](backend-vercel.md)
- [P0 Play Store Blockers](../p0-play-store-blockers.md)
- [Google Play Billing SDK Reference (App)](../../DelipuCash/docs/GOOGLE_PLAY_BILLING.md)
