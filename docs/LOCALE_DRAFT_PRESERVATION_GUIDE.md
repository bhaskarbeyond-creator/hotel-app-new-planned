# AtithiOps V4 — Locale Draft Preservation Integration Guide

Drop-in integration specification for `WaveCDestinationRoute.tsx` and multi-step form shells to prevent unsaved form edits from being discarded when users switch between `en`, `te`, `hi`, `ta`, and `kn` locales.

---

## 1. Root Cause Addressed

In `WaveCDestinationRoute.tsx:22-31`, changing the active locale triggers route/dictionary re-rendering that can reset uncontrolled or freshly mounted form inputs unless unsaved form fields are explicitly preserved outside transient React component state.

---

## 2. Security & Privacy Boundaries (Zero-PII Rule)

`LocaleDraftPreserver` (`server/v4LocaleDraftPreserver.ts`) enforces strict fail-closed hygiene:
1. **Never Persists PII or Secrets:** Keys matching `aadhaar`, `pan`, `otp`, `password`, `token`, `jwt`, `csrf`, `upi`, `vpa`, `bank`, `accountNumber`, `ifsc`, `cvv`, or `biometric`, as well as field values matching PAN/Aadhaar/JWT/IFSC patterns, are automatically stripped and NEVER retained.
2. **No `localStorage` Auth Storage:** Draft snapshots never hold session cookies, CSRF tokens, or auth credentials.
3. **4-Role + Tenant Scoping:** Every draft key binds length-prefixed `[tenantId, userId, role, routeId, formId]` for `ADMIN`, `BUYER`, `AGENCY`, or `WORKER` only.
4. **TTL & Memory Cap:** Hard upper TTL of `<= 30 minutes` (`1,800,000 ms`) and bounded LRU cap (`maxDrafts`).

---

## 3. Drop-In Lifecycle Flow for `WaveCDestinationRoute.tsx`

1. **Before Locale Switch (`onBeforeLocaleChange`):**
   - If form `dirty === true`, call `saveDraft({ tenantId, userId, role, routeId, formId, locale: currentLocale, dirty: true, expectedVersion, nowUtc, fields })`.
   - Store returned `snapshot.version` in parent shell ref.
2. **After Locale Re-Render (`useEffect` on `locale` / mount):**
   - Call `restoreDraft({ tenantId, userId, role, routeId, formId, targetLocale: nextLocale, nowUtc })`.
   - Rehydrate non-PII form state from `result.snapshot.fields` if `result.found === true`.
3. **On Explicit Submit / Reset:**
   - Call `clearDraft({ tenantId, userId, role, routeId, formId })` immediately after confirmed API mutation success.
4. **On Logout / Tenant Switch:**
   - Call `clearPrincipalDrafts({ tenantId, userId })` unconditionally to purge all in-memory snapshots.
