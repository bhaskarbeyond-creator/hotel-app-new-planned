# AtithiOps V4 — Wave C executive polish / independent quality gate
**Candidate:** local branch `polish/wave-c-27b48d1`, exact base `27b48d1256ca4c3b913a2b6de3ef318ec4e76d35` (remote branch `audit/v4-isolated-slices`).
**Date:** 1 January 2027 (IST). **Gate:** CONDITIONAL / isolated frontend candidate; **VETO for production / paid-pilot readiness certification**. No remote writes. No ZIP. No promotion of capability, delivery or verification flags.

## 1. Boundary and baseline truth

The real commit and its GitHub Actions run were inspected. [Base CI run 53035300089 / #472](https://github.com/bhaskarbeyond-creator/hotel-app-new-planned/actions/runs/53035300089) was **failure**, with verify failing its deterministic tests (step 10), PG16 failing (step 9), Playwright cancelled. Therefore the base is not a 3/3-green certified release. The supplied 155/155 and 12/12 rollout numbers are owner checkpoint context, NOT independently recertified in this frontend-only lane.

The patch changes only `src/components/waveC/**`, `src/views/LandingPage.tsx`, `e2e/waveCE2e.pg16.spec.ts` and this report. No gm25 change was necessary. No server, database migration, registry, frozen UI kit, dependency lock or rollout-gate changes. No writes to main or the other five lanes. No new role, worker charge, wallet, DBT-path change, or disclosure of raw restricted identifiers; existing money/role navigation invariants were retained. Verified frozen contents against the exact base:

| Path | Git blob / hash |
|---|---|
| `src/domain/waveCClient.ts` | `4e1ee6b35adf261ab21852ce15a8318a440c3813` |
| `package-lock.json` | `299cef7a346d29589875cd37ccae7b1d6d519011` |
| Lock SHA-256 | `9d6d6bd9e2fbfd58d97db91a2b917f86c9f36f1d15925ae016ee5f5e3dff9f71` |
| `ui-kit/tokens/web.css` | `75f08a7211f3647abae2f70aed6a4ba5083abb57` |

## 2. What actually changed

| Shell | Implementation evidence (candidate file:line) | Honest boundary |
|---|---|---|
| Dual control | `src/components/waveC/DualControlQueueShell.tsx:21–52,114–163,177–221` — maker/checker strip, source/proposed comparison; BigInt-backed paise via unchanged `src/domain/waveCBindingsClient.ts:16–20`; localized action stage, ≤300s MFA policy, native confirm dialog, bidirectional keyboard trap, Escape, focus return, busy mutation fencing, CAS. | Digest / decision timestamps / session token expiry not available in strict API projection. SHA-256 chip shows unknown; grant issued only on real success. |
| Scoped table | `src/components/waveC/ScopedDataTableShell.tsx:97–103,135–172,180–215` — desktop columns, <640px cards, 44px actions, row details, sheet, real GST/analytics attachment download and date-range export creation. | Not a substitute for map, calendar, dispatch or enterprise bulk tooling. GST/analytics browser receives no independent hash; neither UI nor report claims verified digest. |
| Metric | `src/components/waveC/MetricSummaryShell.tsx:22–50` — KPI hierarchy, threshold policy k≥5, explicit suppressed/unknown, backend bands and real as-of. | No invented trend, SLA deadline or breakdown; no new backend policy certification. |
| Intake | `src/components/waveC/SecureIntakeFormShell.tsx:10–24,134–141,189–238` — inline validation, localized sanitized error messages, sectioned input and persisted receipt readback, national emergency directory link only for a validated server entry, masked contacts. | No dispatch guarantee. Provider errors are not presented as success. |
| Preference | `src/components/waveC/PreferenceControlShell.tsx:29–90,108–139` — confirmed baseline/dirty form, row version, CAS, server read-after-write and conflict reload/discard, no unchanged save, no secret storage. | Locale switching unmounts shell state; dirty cross-language navigation requires further protection. |
| Editorial | `src/components/waveC/ContentPolicyPageShell.tsx:3–12`, `wavec-executive.css:81,147–152` — constrained measure, Indic line-height, draft/legal status, public navigation cards. | Not a trust certification, approved pricing, or assurance of contract/legal coverage. |

The shared Light Mode stylesheet (`wavec-executive.css:68–168`) is lazy and token-only; no new global resets or dark mode. CSS uses fluid dimensions, shared semantic tones, narrow cards, native dialogs, focus treatment, reduced-motion query. Route-local lazy copy added in `WaveCPolishLocale-{en,te,hi,ta,kn}.ts` and `wavecFormCopy.ts:7–31`; one extra locale chunk on first use, immutable translations only. `WaveCDestinationRoute.tsx:22–32` loads the selected dictionaries, reports failures honestly, and remounts stateful shells by contract/locale. Landing spacing, long-script wrapping, standard link modifier behavior and reduced motion refined without copy/claims inflation.

## 3. Measured performance and visual change

Exact gzip bytes using Node zlib `gzipSync(readFileSync(asset))` on real production builds (same dependency lock, base and candidate; Node v24.24.0 / npm 11.21.3). The lazy CSS is the compiled asset containing `wavec-executive.css`; do not conflate with initial CSS.

| Asset | Base B | Candidate B | Delta B |
|---|---:|---:|---:|
| Initial CSS | 9,118 | 9,144 | +26 |
| Entry JS | 25,394 | 25,391 | -3 |
| Lazy Wave C CSS | 1,363 | 3,158 | +1,795 |
| Lazy Wave C route JS | 21,539 | 30,651 | +9,112 |
| Largest lazy JS, candidate | — | 64,909 | — |

Candidate CSS + JS entry budgets still below existing ratchets 9,724 / 28,016 B by 580 / 2,625 B respectively; **not** an assertion that the lazy route is free. Existing locale chunks unchanged EN 10,793, TE 10,615, HI 10,417, TA 10,162, KN 10,096 B gzip; added form-shell copy chunks EN 1,061, TE 1,556, HI 1,508, TA 1,511, KN 1,543 B. Incremental first Wave C visit cost (route CSS + route JS + selected new locale only) +11,968–12,463 B gzip. Transfer sizes are not runtime/LCP/INP metrics. Slow-network/low-memory Android performance remains unmeasured.

Real local Chromium screenshots and geometry for public landing and Telugu editorial (candidate visual capture before the final download/SOS test and selected copy additions) (exact base and candidate; 375×812 / 1280×812; eight captures):

| Measurement | Base | Candidate |
|---|---:|---:|
| Desktop editorial article width | 1,184 px | 767 px (-35.2%) |
| Telugu heading line-height, desktop | 41.6 px | 51.584 px (+24%) |
| Telugu heading line-height, mobile | 30 px | 37.2 px (+24%) |
| Min visible button height (each capture) | 44 px | 44 px |
| Document scroll width (all sampled states) | exactly viewport | exactly viewport |
| Landing full height at 375 | 2,650 px | 2,678 px |
| Landing full height at 1280 | 1,141 px | 1,197 px |

Reviewer inspected these public/editorial render captures: no apparent Telugu clipping; calmer reading measure. Mobile landing remains long; below-fold language buttons around y≈868 on the sampled screen; three-row navigation is still dense. The editorial title sits outside the constrained article. No authenticated screen before/after screenshot suite, no actual hotel users, no actual Android device, no manual screen reader, no measured conversion lift or 1.4–2× adversarial translation-expansion corpus. Browser emulation and axe are helpful, not an accessibility certification.

## 4. Reproducible verification

Use exact base + patch, `npm ci`, `npx tsc --noEmit`, `npm run build`, `node scripts/check-wave-c-contracts.mjs`, `node scripts/check-ui-rollout-gates.mjs`, `node --import tsx --test src/navigation/waveC/waveC.test.ts`. Frozen file blobs and allowlist independently checked against 27b48d1, not just the rollout script. The initial clone was shallow; its first rollout scan printed a missing HEAD~1 warning even though it returned PASS; one parent fetched and rollout rerun on baseline and candidate. Both fail the overall gate (exit 1): base commit already modifies six frozen paths relative to e03a27c (033u migration, package.json, server/stubGapPackA*.ts); the candidate additionally introduces this owner-required docs path, which the unchanged script does not allow. Ratchet checks themselves pass. Exact-base scope verification is independent; no weakening or editing of the gate. Record below is local only.

For actual browser verification: PG **16.15** trust-auth loopback-only disposable cluster, original CI migration order and runtime grants; existing fixture assertions require PG16, `app_runtime` non-bypass RLS and FORCE RLS. Chromium 158.0.8127.0 from isolated `@sparticuz/chromium@158.0.1` scratch extraction (Playwright CDN inaccessible); no repo dependency change. Use `DATABASE_URL` of an isolated migrated test DB and `GM25_CHROMIUM_PATH` executable; `npx playwright test --config=playwright.gm25.config.ts e2e/waveCE2e.pg16.spec.ts`. Browser tests make real app HTTP calls and fixture database checks, no mocked APIs. Local Node v24.24.0 differs from the Node 22 target; CI remains mandatory.

| Test / gate | Result |
|---|---|
| TypeScript `npx tsc --noEmit` | EXIT 0 |
| Production `npm run build` | EXIT 0 |
| Wave C static contract | PASS (not operational acceptance) |
| Size/quality ratchets | PASS; overall rollout script EXIT 1, frozen-path checks reject inherited base changes plus report (see above) |
| Navigation unit suite | 3/3 PASS (exit 0) |
| Baseline representative actual PG16 / Chromium | 4/4 (public status and agency directory, both widths) |
| Interim 48-test candidate | 47 pass / 1 fail: ADMIN mobile KN dictionary load while production artifacts were being rebuilt; not attributed solely to asset replacement without stable rerun |
| Final stable candidate (52 tests, 26 per width) | 52/52 PASS, EXIT 0, 4.7m; 0 failed/skipped. All 14 added cases passed, including both widths for actual GST/analytics download and emergency directory. Prior ADMIN/KN failure did not recur. |
| Final scoped Axe / geometry | PASS: 470 main-region locale/geometry checks + 4 approval-dialog axe checks (94 completed layout invocations × 5 locales, plus 4 explicit dialog scans); zero axe violations of any severity and zero document-width overflow in sampled states. |
| Dark mode source gate | 0 matching violations across src/index (PASS) |
| `git diff --check` / path allowlist / `git apply --check` on exact clean baseline | PASS; 17 allowlisted paths, zero forbidden-path diff |

Axe uses WCAG 2 A/AA + WCAG 2.1 AA tags, native Chromium main[lang] and opened approval dialog, checks entire violation arrays (not just serious/critical). Geometry checks document scrollWidth ≤ viewport along five real script selections. `e2e/waveCE2e.pg16.spec.ts:9` implements layout/axe; :18–28 and :53–62 approval Tab/Shift+Tab/Escape/return and MFA/persisted decisions; :183–208 route and editorial matrix; :212–237 actual asset and emergency checks. Actions cover provider-denied 503, persisted preferences, independent maker/checker, private invite receipt, roster export, device/session revocation. This is not an all-288-destination audit, full-page axe, every error-code permutation, every viewport, or a localization linguistic review. The layout helper may sample a loading-state read before all data settles on route-only tests; assertion counts do not prove all populated states.

## 5. Fifteen high-ROI flow families (selected actual evidence, no blanket WIRED/VERIFIED claim)

| Flow | Evidence / gap |
|---|---|
| 1 ADMIN approvals | Independent checker, exact large INR credit value, MFA, focus and stored approval exercised in both widths. Audit digest/times unavailable. |
| 2 ADMIN command/SLA | Route matrix, readable privacy-band card; no dated SLA evidence/timer countdown from current payload. |
| 3 ADMIN payout batches | Real create/detail, unavailable provider guarded; no live payout or reconciliation sign-off. |
| 4 ADMIN webhooks | Read-only route matrix; no real key, delivery or replay certification. |
| 5 ADMIN governance | Risk-register route + six real control forms; not whole governance operations. |
| 6 BUYER venue map/zones | Both show scoped real table rows; not actual map/geometry/edit workflow (P1). |
| 7 BUYER billing/GST | Scoped attachment control, seeded invoice CSV content and attachment filename verified in both widths; no CA sign-off. |
| 8 BUYER analytics | Fill-speed bands, date-range export creation and real attachment (200, CSV filename) verified in both widths; no historical series, populated export-row reconciliation or cohort provenance proof. |
| 9 BUYER team/approvals | Real property/team/CAS preferences; not every join/revoke/approval permutation. |
| 10 AGENCY urgent fill/dispatch | Route matrix urgent fill + handover; dispatch provider guarded elsewhere, no live fill/dispatch delivery. |
| 11 AGENCY appeals/holds | Independent review and hold request with real backend persistence; mixed appeal semantics disclosed and provider/legal settlement not certified. |
| 12 WORKER emergency SOS | Validated directory and only the national 112 telephone link, both widths; not a promise of private responder or provider dispatch. |
| 13 WORKER shifts/earnings | Both read-model destinations sampled; no real payment, GPS or end-to-end shift completion in this wave. |
| 14 WORKER devices/language | Real session revocation and language preference round trip; no app-wide TA/KN support. |
| 15 PUBLIC trust/pricing/invite | Honest draft pricing/policy, genuine private invite acceptance/agency receipt, actual service status; no legal terms/payment claim or fabricated trust badge. |

## 6. Competitor SWOT — relevant publicly documented capabilities, not copied product UI

- Awign [gig staffing](https://www.business.awign.com/solutions/gig-staffing) and Taskmo [job search](https://taskmo.com/job-search-app): distribution, discovery, staffing execution; our scoped intake and agency-compliance flows improve trust, but discoverability, verified fill latency, demand liquidity and multilingual mobile acquisition are unproved.
- Harri [workforce platform](https://live.harri.com/) and Deputy [hospitality](https://www.deputy.com/industry/hospitality): integrated hiring, scheduling, attendance and labor control; our exact-money approval UX, scoped policies and privacy are useful differentiation; current route lists cannot compete with demand-based interactive schedules, labor-cost forecasting or enterprise workflow depth.
- Instawork [temporary workers](https://www.instawork.com/temporary-workers) / [find staff](https://help.instawork.com/en/articles/9829602-how-to-find-staff-on-instawork): roster, vetted matching and time clock; our agency/hotel/worker division, worker-fee promise and transparent receipts are relevant, but real fill reliability, repeat roster, time-clock continuity and trust behavior are not validated.
- Urban Company [partner earnings index](https://investorrelations.urbancompany.com/announcements-and-highlights/service-partners-earnings-index-9m-fy26): partner experience, earnings clarity and trust. Our direct DBT/no worker fee/no wallet invariants are preserved; user-facing proof of reliable safety response, actual earnings, and day-to-day adoption remains a gap.

**Strength:** honest operational states, exact currency, accessible responsive shells, distinct role scope. **Weakness:** generic shell UX vs highly specialized venue/schedule/dispatch products and missing evidence. **Opportunity:** prove hospitality workflows with real 5-star GM/agency/worker usability tests and measured operational SLAs. **Threat:** competitors' existing network liquidity and polished purpose-built controls; attractive generic data cards alone are not a defensible advantage. Sources are vendor documentation/claims, not a neutral live usability benchmark.

## 7. Three adversarial auditor re-scores

Three independent in-session agents implemented disjoint lanes then cross-reviewed other lanes and candidate evidence. These are separate scoped professional judgments, NOT outside vendor or real-user certification or four-platform unanimity. No agent attested 10/10. The scores reflect evidence available at review, not a fabricated numerical uplift after tests.

| Auditor | Score | Verdict / reason |
|---|---:|---|
| UX / enterprise | 7.0/10 (base sampled 6.0) | Conditional. Real improvement in editorial and shared interaction hierarchy; authenticated before/after visual corpus and bespoke enterprise workflows missing. |
| A11y / L10n / mobile | 7.5/10 provisional | Conditional. Indic layout, responsive controls and native keyboard behavior improved; no manual assistive-tech or low-end Android evidence, state loss across locale and incomplete legacy languages. |
| Competitor SWOT / architecture | 7.1/10 | Conditional. Honest role-bounded architecture and vendor-aligned needs, but breadth insufficient for a GM to decide paid pilot from UI alone. |

Ten-dimension lead-review rubric (0=absent, 5=partial, 8=strong supported scoped evidence, 10=repeatable complete production evidence). Scores are qualitative evidence-bound, not independently measured product adoption or math precision: Colour 8 (token use); Brand 7 (public hierarchy); Typography 8 (measured readability); Mobile 7.5 (375 emulation only); Desktop 7.5 (1280/policy/table); Enterprise 6.5 (generic venue/queue); Navigation 6.5 (landing density, locale state); Workflow 7 (real selected actions, provider block); Analytics 6 (bands, not trends); Operational Controls 7 (CAS/MFA, audit gaps). Mean 7.1/10. Unassessed dimensions of real device, assistive tech, cross-platform and customer validation are not silently converted to 10/10.

## 8. Remaining prioritized punch list and acceptance criteria

- **P0 release gate (not new frontend defect):** exact base CI red; never sign production until merged exact-head verify + PG16 + Playwright/axe 3/3, with role isolation, real external keys, CA/legal approval and Vizag Pilot #001 plus unanimous independent approval. The integration owner must resolve the existing frozen-path policy conflict and authorize the explicitly requested report path; this lane did not alter the gate. Other lanes own parallel security/migration fixes. No claim of full-repo P0/P1 closure.
- **P1 evidence API:** `src/domain/waveCBindingsClient.ts:165–170` strict plan schema omits decision SHA-256, event timestamps, MFA expiry. Add canonical, sanitized read-only evidence via responsible backend/client lane; tests tamper/replay, actual expiry, and append-only audit proof. Current chip is unknown, never fabricated.
- **P1 venue map:** `server/stubGapPackBApi.ts:338–355` and `src/navigation/waveC/buyer.ts:373–425` list ID/status/time with no geometry/capacity/version UX. Deliver real per-property sanitized map/zone editor & CAS, complete keyboard equivalent behind authorization. No unauthorized exact GPS in notifications.
- **P1 dirty navigation:** `src/components/waveC/WaveCDestinationRoute.tsx:22–31` remounts by locale, can lose unsaved edits. Add centralized unsaved-change guard (explicit preserve/discard); five-script switches while dirty test and keyboard-focus restoration.
- **P1 queue scale:** `server/waveCBatch2Api.ts:117` and `server/waveCBatch3Api.ts:129` cap 100 rows, no surfaced cursor/count; build scoped cursor/search, retain selection/CAS, prove >100 pending entries with no hidden actionable records.
- **P1 metric privacy/analytics:** `src/domain/waveCBindingsClient.ts:166–170` existing old band values 10–19/20+ differ from mandated 10–14/15+ (M3 parallel lane); never reband/synthesize client-side. Coordinate new backend schema+projection+UI with k≥5, suppression on small cohorts and actual time series/SLA feed; exact live reconciliation and isolation.
- **P1 evidence breadth:** actual paid-provider dispatch, 409/422/503 and offline uncertain-state UX across real permutations; all top-flow user actions and roles, populated states, cross-role denial, one-handed Android; 0 axe serious/critical + manual TalkBack/NVDA, real five-script linguistic review and explicit 2× expansion stress; capture authenticated before/after with no sensitive values.
- **P2 visual/language:** raw domain enums and receipt/status fallback (`wavecFormCopy.ts:38–40`), some ISO dates, dense public header, languages below fold, global app/legacy session panel only three locales; complete contextual translations, locale-aware data and native type evaluation while preserving exact monetary value.
- **P2 performance:** measure lazy-route cold load and locale switching on throttled Android (LCP/INP, transferred bytes, memory), test stale/service-worker upgrade and actual reduced motion; no speculative chart bundles or theme rewrite.

**Recommendation:** hand off isolated patch to its integration branch; do not push main or mark VERIFIED. Merge coordination against the other five lanes and fresh real CI required. A five-star GM should NOT sign a paid pilot on UI/UX alone. The candidate is a substantial visual/interaction increment, not an unconditional five-star enterprise or production release.
