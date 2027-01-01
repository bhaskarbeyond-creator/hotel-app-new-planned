# E2E Contract Matrix

Unified Playwright verification matrix across all `12` specs in `e2e/` (`3` baseline suites + `9` V4 contract suites), executed via `scripts/run-e2e-contract-suite.mjs`.

## 1. V4 Contract & Journey Suites (`e2e/v4*.spec.ts`)

| Spec File | Coverage Domains | Target Runtime / Auth | Key Assertions |
| --- | --- | --- | --- |
| `e2e/v4Wcag21AaLightMode.spec.ts` | WCAG 2.1 AA, Light Mode `--ao-*`, Public & 4-Role Portals | Vite preview / API routes (`1440x900` & `375x812`) | `<main>` presence, unique `<nav aria-label>`, `Tab` focus visibility, `0` `dark:` tokens, `>=44x44px` targets, `0` critical/serious Axe issues |
| `e2e/v4FiveLocaleParity.spec.ts` | 5 Locales (`en/te/hi/ta/kn`), Pan-India Neutrality | Vite preview / `/dev` & `/` (`1440x900` & `375x812`) | `<html lang>`, non-empty localized copy, `0` raw keys (`waveC.*`/`common.*`), `0` `{count}`/`\uFFFD`, multi-city `INR · Asia/Kolkata` |
| `e2e/v4MobileViewportTouchTargets.spec.ts` | Mobile `375x812` & `390x844`, Public & Portal Shells | `E2E_BASE_URL` (`http://127.0.0.1:4000`) | `0` horizontal overflow, visible mobile nav, `>=44x44px` buttons/links, `0` console/page errors |
| `e2e/v4ErrorHandlingAndOfflineState.spec.ts` | Error Envelopes, `Cache-Control`, Offline Recovery | `E2E_BASE_URL` (`http://127.0.0.1:4000`) | `401`/`404`/`405` JSON envelopes (no HTML stack), `Cache-Control: no-store`, `context.setOffline(true -> false)` recovery |
| `e2e/v4InjectionAndPathTraversal.spec.ts` | Security Regression (SQLi, Prototype Pollution, Traversal) | `E2E_BASE_URL` (`http://127.0.0.1:4000`) | SQLi, `__proto__`, `../`, `%00`, `\u202E`, malformed `%` fail closed (`400`/`401`/`404`), `0` `500` or SQL/stack leaks |
| `e2e/v4PiiZeroLeakE2e.spec.ts` | Privacy, Secret & Header Zero-Leak | `E2E_BASE_URL` (`http://127.0.0.1:4000`) | `0` raw Aadhaar/PAN/OTP/JWT/keys/GPS, no `X-Powered-By`, no `Set-Cookie` on unauth/auth errors |
| `e2e/v4JourneyBuyerShiftLifecycle.spec.ts` | `BUYER` 8-Step Shift Lifecycle & Cross-Role RBAC | Always-on `401` + `E2E_BUYER_COOKIE` | `today-shifts` -> `shift-feed` -> `bookings` -> `attendance-summary` -> `approvals/queue` -> `gate/checkouts` -> `invoices/payment-status` -> `compliance/muster-archive` |
| `e2e/v4JourneyAgencyComplianceDispatch.spec.ts` | `AGENCY` 6-Step Compliance/Dispatch & Maker!=Checker | Always-on `401` + `E2E_AGENCY_COOKIE` | `dispatch/board` -> `dispatch/transport` -> `vault/pf-esic` -> `vault/licences` -> `vault/insurance` -> `settlements/summary`; `AGENCY` `403` on appeal decision |
| `e2e/v4JourneyWorkerScanAndZeroFee.spec.ts` | `WORKER` 6-Step Callouts/Scan & Rs. 0 Direct DBT | Always-on `401` + `E2E_WORKER_COOKIE` | `standby-callouts/offers/mine` -> `scan/offline-queue` -> `scan/receipts` -> `scan/history` -> `earnings/statements` -> `earnings/zero-fee` (`worker_fee_paise === '0'`, DBT only) |

## 2. Baseline E2E Suites (`e2e/*.spec.ts`)

| Spec File | Coverage Domains |
| --- | --- |
| `e2e/smoke.spec.ts` | Core UI smoke, `EN/తె/हि` header switch, cookie CSRF session lifecycle, Buyer/Worker portals |
| `e2e/mobile.spec.ts` | `375x812` offline IndexedDB queue recovery, Indic typography line-height, role route targets |
| `e2e/stress.spec.ts` | Rapid tab/locale switching stress, CSV formula escaping, multi-city policy packs, Pixel 5 Axe scan |

## 3. Runner Commands

```bash
# Dry-run discovery & JSON summary (no live server required)
node scripts/run-e2e-contract-suite.mjs --dry-run --base-url http://127.0.0.1:4000

# Live execution against running API/UI server
node scripts/run-e2e-contract-suite.mjs --base-url http://127.0.0.1:4000

# Manifest & guard contract unit tests
node --import tsx --test server/v4E2eSuiteManifest.test.ts
```
