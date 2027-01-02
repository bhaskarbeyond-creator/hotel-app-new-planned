# AtithiOps V4 — Security Headers, Cookie & Browser Hardening Reference

> **Target Baseline:** AtithiOps V4 (`HEAD = 75a6d31`)
> **Scope:** Authoritative engineering & VAPT reference for session cookies (`__Host-ao_session`), CSRF/Origin guards, single-use `X-MFA-Step-Up`, HTTP response security headers, client storage boundaries, and Light-Mode-only CSS enforcement (`zero dark:*`).

## 1. Session Cookie Hardening (`__Host-ao_session`)
Implemented in `server/cookieSession.ts` and `server/productApi.ts`:
- **Cookie Name Prefix:** `__Host-ao_session` (HTTPS origin, `Path=/`, no `Domain`).
- **Flags:** `HttpOnly; Secure; SameSite=Lax; Path=/`.
- **Server Storage:** SHA-256 digest only (never raw token).
- **Cookie-Tossing Protection:** Single-cookie strict parser (`401` on duplicate headers).
- **Timeouts & Clear:** `15m` idle (`ADMIN`), `30m` idle (`BUYER`/`AGENCY`/`WORKER`), `8h` absolute cap; logout sets `Max-Age=0`.

## 2. CSRF, Strict `Origin` & Single-Use `X-MFA-Step-Up`
- **Strict Origin & `Sec-Fetch-Site`:** Rejects missing/mismatched `Origin`/`Referer`, `Origin: null`, or `cross-site` with `403 ORIGIN_FORBIDDEN` before touching idle expiry.
- **Session-Bound CSRF:** `X-CSRF-Token` required on all cookie-auth mutations (`403 CSRF_INVALID`, constant-time compare).
- **Action-Bound MFA Step-Up:** `X-MFA-Step-Up` (256-bit, `300s` TTL, atomic single-use `WHERE consumed_at IS NULL`, action-scoped; immediate `112` SOS ack bypasses MFA intentionally).

## 3. HTTP Security Headers (`API` & `Document`)
- `X-Powered-By`: Absent (Node `http.createServer`).
- `X-Content-Type-Options`: `nosniff`.
- `X-Frame-Options`: `DENY`.
- `Cache-Control` (API): `no-store`; `sw.js` excludes `/api/*` (`runtimeCaching: []`).
- `Content-Security-Policy` & `Strict-Transport-Security` (`max-age=31536000; includeSubDomains`): verify on staging/edge via `curl -I`.

## 4. Client Storage, Service Worker & CSS Hardening
- **Zero `localStorage` tokens:** `localStorage` stores only `atithiops.lang`; `IndexedDB` (`atithiops-offline-queue`) accepts only 8-segment `v3` `CLOCK_QR` tokens and wipes on logout.
- **Service Worker:** Static shell only, excludes `/api/*` & internal blueprints.
- **Zero `dark:*`:** Light Mode `--ao-*` tokens only (`check-ui-rollout-gates.mjs`).
