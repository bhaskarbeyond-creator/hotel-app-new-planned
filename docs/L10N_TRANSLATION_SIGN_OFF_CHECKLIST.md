# AtithiOps V4 — 5-Locale Translation & L10N Sign-Off Checklist

## 1. Automated Gate (Must Pass in CI)
All 5 supported locales (`en`, `te`, `hi`, `ta`, `kn`) must pass `checkLocaleBundleParity(...)`:
- [ ] **100% Key Parity:** `missingKeys === []` and `extraKeys === []` against canonical `en`.
- [ ] **Non-Empty Values:** Zero empty or whitespace-only translation strings (`EMPTY_VALUE`).
- [ ] **Exact Placeholder Parity:** Every `{var}` and `{{var}}` token multiset matches `en` (`PLACEHOLDER_MISMATCH`).
- [ ] **XSS & Control-Char Hygiene:** Zero `<script>`, `<iframe>`, inline `on*=` handlers, `javascript:` URIs, or raw ASCII control bytes.
- [ ] **Pan-India INR Formatting:** Zero `$` or `USD` artifacts in worker/buyer financial copy (`CURRENCY_FORMAT_WARNING`).

## 2. Native-Speaker Human Review Gate (Honest Pre-Pilot Requirement)
Automated parity proves structural completeness and placeholder/XSS safety — **it does NOT certify idiomatic accuracy, legal clarity, or cultural appropriateness**. Before customer launch in each region:
- [ ] **Telugu (`te` — Vizag Pilot #3):** Native reviewer verifies SOS, grievance, DPDP consent, and bank-DBT payout terms are unambiguous for banquet & housekeeping workers.
- [ ] **Hindi (`hi`):** Native reviewer verifies statutory minimum-wage, overtime, and PoSH notices read clearly without machine-translated idioms.
- [ ] **Tamil (`ta`):** Native reviewer verifies date/currency phrasing (`₹`), imperative action labels, and zero truncation on mobile screens.
- [ ] **Kannada (`kn`):** Native reviewer verifies worker onboarding, shift-break notices, and credential expiry alerts.

## 3. Release Evidence
Attach the deterministic `reportDigestSha256` alongside reviewer sign-offs in the release ticket before flipping pilot feature flags.
