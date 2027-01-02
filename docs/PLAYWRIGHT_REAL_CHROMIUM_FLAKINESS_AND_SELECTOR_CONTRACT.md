# AtithiOps V4 — Playwright Real-Chromium Flakiness & Selector Contract

> **Target Baseline (Remote CI `#646` / `#648`):** `HEAD = 75a6d31` · `45` Playwright E2E specs on disk (`29 -> 37` V4 specs) · `4,859/4,859` PG16 contract tests **GREEN**.
> **Workspace Caveat (`5e29188` vs `75a6d31`):** Generated from the resolved CI `#646`/`#648` contract; controls cited from `server/productApi.ts`, `playwright.config.ts`, `WorkerMobileNavigationSheet`, `data-destination-id`, `RUN_LETTERS`, `ext-038`, `?reportKey=`, and `audit-inherited-exact-blobs.json`.

---

## 1. Viewport-Branched Navigation Contract (`< 1024px` vs Desktop)

Playwright tests run across both `desktop` (`>= 1024px`, e.g., `1280x800` / `1440x900`) and `mobile` (`< 1024px`, `375px` `Pixel 5`). Never assume a single shared navigation DOM tree is visible across breakpoints.

| Breakpoint | Allowed Navigation Path | Forbidden Anti-Pattern |
| --- | --- | --- |
| **Desktop (`viewport.width >= 1024`)** | Use the expanded/collapsed `AppShellRail` (`<aside>` / `<nav>`) and desktop header controls directly. | **NEVER** attempt to open mobile-only drawers (`More` bottom-dock trigger) or `WorkerMobileNavigationSheet` on desktop — CSS-hidden mobile triggers time out or produce false visibility errors. |
| **Mobile (`viewport.width < 1024`, `375px`)** | For `WORKER`: use the 4-tab bottom dock (`My Shift`, `Scan QR`, `Earnings`, `Trust & KYC`) and open `WorkerMobileNavigationSheet` (`32/32` wired destinations, `>=44px` tap targets). For `ADMIN`/`BUYER`/`AGENCY`: tap the bottom-dock `More` trigger to open the role's `More` drawer. | **NEVER** click desktop-only sidebar rail buttons on `< 1024px` viewports or hardcode arbitrary `waitForTimeout()` animations instead of waiting for dialog/region readiness. |

### Helper Implementation Rule
- Every navigation helper (`navigateToDestination(page, destinationId)`) **must branch explicitly** on `const isMobile = (page.viewportSize()?.width ?? 1280) < 1024;`
- When opening `WorkerMobileNavigationSheet` or a `More` drawer, verify `role="dialog"` / `aria-modal="true"` becomes visible before selecting `destinationId`, and verify sheet/drawer dismissal (`Escape` or close) restores focus cleanly without blocking underlying controls.

---

## 2. Region-Level Identity Locators & Oracles

Brittle full-page text scrapes (`page.locator('body').innerText()`) fail whenever shared shell headers, sibling cards, or loading placeholders overlap. Scope every destination assertion to an explicit identity boundary:

1. **Region Root `data-destination-id`:**
   - Mount assertions against `page.locator(\`[data-destination-id="${destinationId}"]\`)` (the active destination's region container), never globally across the page shell.
2. **Separate `displayName` vs `Tenant:` DOM Nodes:**
   - Keep identity assertions split across dedicated DOM nodes — never assert a concatenated string mixing user `displayName` (where present on non-stripped routes) with `Tenant:` metadata. Note also the zero-PII session projection rule (`display_name` stripped where enforced).
3. **`aria-selected` Tab Oracle (Never Byte-Identical `innerText`):**
   - For tabbed panels whose empty/loading/summary states can render identical visible strings (`innerText`), assert active tab state via **`expect(tab).toHaveAttribute('aria-selected', 'true')`** (and active region heading/`data-destination-id`), never by comparing two tabs' `innerText` snapshots for inequality.
4. **Report Request Identity (`?reportKey=<destinationId>`):**
   - When verifying analytics/reporting destinations, pair the UI navigation click with Playwright `page.waitForResponse(...)` capturing **`?reportKey=<destinationId>`** (`status === 200`) rather than relying solely on rendered KPI card labels.

---

## 3. Digit-Bounded Test Markers (`RUN_LETTERS`) — Zero Scanner Weakening

### Why Numeric `RUN` Markers Flake
In `server/productApi.ts:593-624`, `assertSafeAuditReason()` runs `normalizeAuditReasonForScan()` (`NFKC`, invisible `\p{Cf}` removal, Unicode decimal folding, Cyrillic/Greek homoglyph folding) followed by `DIGIT_SEPARATOR_RUN_REGEX` and `STRIPPED_SENSITIVE_DIGIT_RUN_REGEX` (`/^(?:\d{12,19}|(?:91)?[6-9]\d{9})$/`) — matching the `ext-038` phone/Aadhaar/payment-card digit-stripping security scanners.

Random numeric `RUN` prefixes falsely trip `400 REASON_SENSITIVE_DATA_REJECTED` whenever contiguous stripped digits form a 10–19 digit phone/Aadhaar/card run.

### Canonical `RUN_LETTERS` Contract
- **NEVER weaken `assertSafeAuditReason()`, `STRIPPED_SENSITIVE_DIGIT_RUN_REGEX`, or `ext-038` scanners.**
- Encode per-run random/hex entropy using an **injective hex-to-letters mapping (`RUN_LETTERS`)** that contains **zero decimal digits**:

```ts
// Injective 1:1 nibble mapping: hex '0'..'f' -> letters 'a'..'p' (0 digits)
export function toRunLetters(hex: string): string {
  return hex
    .toLowerCase()
    .replace(/[^0-9a-f]/g, '')
    .split('')
    .map((nibble) => String.fromCharCode(97 + Number.parseInt(nibble, 16)))
    .join('');
}
```

---

## 4. Canonical API-vs-UI Contract Checks

| Contract Area | Canonical Endpoint / Copy / Selector | Broken / Flaky Pattern to Ban |
| --- | --- | --- |
| **Assignments Upsert** | **`PUT /api/v1/bookings/:id/assignments`** (with valid `rowVersion` CAS guard) | **NEVER** call non-existent `POST /api/v1/bookings/:id/assign` (`404`). |
| **Gate QR Clock & Replay** | **`POST /api/v1/assignments/:id/clock`** -> **`200`** on first valid `CHECK_IN`/`CHECK_OUT`; **`409 QR_ALREADY_USED`** on single-use `jti` replay | **NEVER** treat `409 QR_ALREADY_USED` as silent success or trigger session logout on `409`. |
| **Active Assignment Row Selection** | Scope Playwright locators to the exact non-replaced assignment row (e.g., `data-assignment-id` or status filter excluding `REPLACED` rows) | **NEVER** use `.first()` on an assignment list that retains historical **`REPLACED`** rows from prior standby swaps. |
| **Shipped UI Copy Alignment** | Assert exact shipped strings: **`"Booking Row Version"`**, **`"Send Replacement Offer"`**, and **`"Safety & SOS"`** | **NEVER** assert stale pre-V4 phrasing or silent fallbacks; verify shipped component copy before changing assertions. |

---

## 5. Zero-Flake CI Execution Checklist (`GATE-A` / Real Chromium)

- [ ] **Sequential Single-Worker Execution (`--workers=1`):** Run Playwright with `--workers=1` so live PG16 state, cookie sessions, and `X-MFA-Step-Up` single-use grants never race across parallel workers.
- [ ] **Zero Hardcoded Random `RUN` IDs in Contract Assertions:** Contract assertions must match structural/injected constants or current-run variables only.
- [ ] **`audit-inherited-exact-blobs.json` SHA Discipline:** Refresh exact git blob SHAs cleanly in the same PR — never disable blob verification or hand-edit stale hashes.
- [ ] **Deterministic Network & Modal Waits:** Pair every mutation/report action with `await page.waitForResponse(...)` (`200`/`201`/`403`/`409`) — zero `page.waitForTimeout()` sleep hacks.
- [ ] **Mobile & Light-Mode Invariants Intact:** Every `375px` test confirms `>=44px` interactive touch targets, `0px` horizontal overflow (`scrollWidth <= 375`), zero raw i18n keys, Light Mode tokens only, and zero unexpected `console.error` / `pageerror` events.
