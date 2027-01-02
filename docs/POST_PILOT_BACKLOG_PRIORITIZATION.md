# `docs/POST_PILOT_BACKLOG_PRIORITIZATION.md` — AtithiOps V4 Ranked Backlog Memo (86 Non-`WIRED` Destinations)

**Revision Baseline:** `origin/audit/v4-isolated-slices` (`fb0231a`) · **Portfolio Split:** `202 WIRED` / **`86 STUB`** (`19 INTEGRATION_PENDING + 24 STATIC_LOCAL + 43 NOT_AVAILABLE`) · **Live Launch Status:** **`VERIFIED = 0 / 288`** (**`NO-GO`**)

> **HONESTY & EVIDENCE RULE**
> - **Zero items are marked complete.** Even the `202 WIRED` destinations remain **`VERIFIED = 0 / 288`** until live vendor, CA/DPDP, and field QA gates pass.
> - Below is the strict prioritization of the **86 non-`WIRED` destinations** (`ADMIN: 18`, `BUYER: 10`, `AGENCY: 9`, `WORKER: 16`, `PUBLIC: 33` = **`86 total`**) into **P0 (Blocks Real-Money Pilot)**, **P1 (First 30 Days Post-Pilot)**, and **P2 (Multi-City Scale)**.
> - Local `/app/applet` has no `.git` directory (`fb0231a` role breakdown `19 IP + 24 SL + 43 NA` is taken directly from the `fb0231a` inventory; exact per-ID reconciliation must be re-run against `manifest.ts` on `fb0231a` before closing any ticket).

---

## Inventory Summary by Priority Tier (`86` Non-`WIRED` Destinations)

| Priority Tier | Scope & Launch Impact | Included Stub Buckets | Primary Owner Types | Release Gate Rule |
|---|---|---|---|---|
| **P0 — Blocks Real-Money Pilot** | Prevents safe money movement, statutory GST/DBT records, KYC attestation, or admin invite onboarding (`NO-GO` until 100% cleared) | All live-money, tax, KYC & invite-gated **`INTEGRATION_PENDING` (`19`)** + tightly coupled **`035_` / DBT `NOT_AVAILABLE`** financial dependencies | **Vendor + Engineering + Legal-CA** | **Hard blocker**: zero real rupees or pilot hotels without passing live tests + CA/DPDP sign-off |
| **P1 — First 30 Days After Pilot** | High-value operational automation, ERP connectors, self-serve public lead capture, and compliance/dispute back-office workflows manageable manually during Week-1 concierge pilot | Remaining **`NOT_AVAILABLE`** role workflows (`BUYER` / `AGENCY` / `ADMIN` / `WORKER` ops) + conversion of core **`STATIC_LOCAL`** intake/trust surfaces | **Engineering + Product + Vendor** | **30-day SLA**: close before scaling beyond initial 3–5 concierge pilot properties |
| **P2 — Multi-City Scale** | Multi-property / multi-city tenant automation, long-tail `PUBLIC` marketing/SEO catalog, and advanced forecasting/template suites | Remaining **`PUBLIC` (`STATIC_LOCAL` + `NOT_AVAILABLE`)** marketing pages + multi-city `ADMIN`/`BUYER`/`AGENCY` scale features | **Product + Engineering** | **Deferred**: do not pull engineering bandwidth away from P0/P1 reliability |

---

## 1. P0 — Blocks Real-Money Pilot (Hard Launch Blockers)

**Exit Rule:** No destination below may leave `STUB` / `VERIFIED = 0` without production credentials, fail-closed `503` tests, PG16 `app_runtime` proof, and written legal/CA sign-off.

| Workstream / Destination Group | Bucket / Blocker Today | Why It Blocks Real-Money Pilot | Exact Owner Type | Concrete Evidence Required to Mark Done |
|---|---|---|---|---|
| **RazorpayX / NPCI Direct Bank DBT Payout Rails** (`admin.approvals.payout-releases`, `admin.finance.payout-batches`, `admin.finance.dead-letter`, `agency.settlements.summary`, `agency.settlements.holds`, `worker.earnings.status`) | `INTEGRATION_PENDING` | Test mode only (`HTTP 200` read-only); `RazorpayX` live payouts disabled, `0` live webhooks; cannot disburse real `₹0`-fee DBT or reconcile `UTR` / `DEAD_LETTER` reversals | **Vendor + Engineering** | Live `RAZORPAYX_*` + `RAZORPAY_WEBHOOK_TENANT_MAP` provisioned; `P1-01`/`P1-02` webhook fixes landed; ₹100 live internal DBT test settles with unique uppercase `UTR`, `Maker != Checker`, and `X-MFA-Step-Up` |
| **Razorpay Standard Collection & Adapter Diagnostics** (`buyer.invoices.payment-status`, `admin.adapters.payments`, `admin.adapters.webhooks`) | `INTEGRATION_PENDING` | Orders/payments webhook routes fail closed (`503 PAYABLE_VERIFICATION_REQUIRED` / `503 DURABLE_STORE_REQUIRED`); cannot collect hotel invoice funds durably | **Vendor + Engineering** | Server-side payable verification + durable `webhook_events` commit wired; ₹1 live capture + replay (`200`) + tamper (`409`) + bad HMAC (`401`) verified |
| **Worker Direct-DBT Ledger Writer & Statements** (`worker.earnings.statements`, `worker.earnings.overtime`, `worker.earnings.zero-fee`, `worker.earnings.history`) | Blocked by missing `finance_worker_pay_terms` writer + `035_` unhold | `finance_worker_pay_terms` has read API only (`zero` production `INSERT`s); `waveBApi` placeholder `'****0000'` fails `035_` regex and omits overtime/base split | **Engineering + Legal-CA** | Atomic shift-close writer populates `finance_worker_pay_terms` + `worker_payout_trackers` (`worker_fee_paise = 0`, `DIRECT_BANK_DBT`, `BigInt` paise, masked `XXXX1234`); PG16 concurrency + Worker E2E pass |
| **GST Invoices, Credit Notes & Tally/Zoho Exports (`FEATURE_HELD_PENDING_035`)** (`admin.finance.credit-notes`, `buyer.invoices.fy-schedule`, `buyer.invoices.gst-downloads`, `buyer.invoices.credit-notes`, `agency.settlements.invoices`) | `INTEGRATION_PENDING` / Held | Blocked pending `CA_ESCROW_RECONCILIATION_SIGN_OFF`, Rule 46 serial unification (`waveEApi` vs `financeControlsApi`), monthly `periodMonth` export filter fix, and live `GST_IRP_*` e-Invoice credentials | **Legal-CA + Vendor + Engineering** | Written CA sign-off on HSN/SAC, PoS CGST/SGST/IGST, Rule 46 & TDS; `GST_IRP_*` IRN/QR live sandbox-to-prod pass; `DRAFT` watermark guard verified |
| **DLT SMS OTP, WhatsApp Fallback & Messaging Adapter** (`admin.adapters.messaging`) | `INTEGRATION_PENDING` | TRAI DLT entity/templates (`MSG91_*` / `TRAI_DLT_*`) unprovisioned; WhatsApp fails closed (`503 PERSISTENT_CONSENT_AND_IDEMPOTENCY_REQUIRED`); blocks real phone OTP & urgent callout fallbacks | **Vendor + Engineering** | TRAI DLT PE ID + templates approved (`EN/TE/HI`); WhatsApp durable consent/idempotency + SMS fallback tested on real Indian handsets |
| **Aadhaar / eKYC & Agency Bank Penny-Drop** (`agency.onboarding.bank`) | `INTEGRATION_PENDING` | Returns `503`/`501` (`KYB_PROVIDER_API_KEY` / `KYB_WEBHOOK_SECRET` unset); cannot verify agency bank ownership or adult worker attestation without manual offline ops | **Vendor + Legal-CA + Engineering** | DigiLocker/eKYC + penny-drop live callback tested; `RAW_AADHAAR_RE` & `SERVER_KYC_PEPPER` verify zero raw Aadhaar storage/logging/API return |
| **Invite-Only Onboarding Email Dispatch** (`admin.access.invitations`) | `INTEGRATION_PENDING` (`503 PROVIDER_UNAVAILABLE`) | Fails closed `503`; admins cannot dispatch expiring onboarding invitations to pilot hotels/agencies electronically | **Vendor + Engineering** | SPF/DKIM/DMARC domain verified, `EMAIL_*` secrets provisioned, `invitations` + `notification_outbox` dispatch & bounce webhook tested end-to-end |

---

## 2. P1 — First 30 Days After Pilot (Operational Stabilization & Scale-Out Foundations)

**Exit Rule:** Acceptable to launch Day-1 Vizag concierge pilot without these automated screens (handled via ops SOPs), **must** be wired & verified within 30 days to support self-serve retention.

| Workstream / Destination Group | Bucket Today | Operational Gap & Why P1 (Not Day-1 Blocker) | Exact Owner Type | Evidence Required to Mark Done |
|---|---|---|---|---|
| **Partner API Client Registry & Key Rotation** (`admin.adapters.api-clients`) | `INTEGRATION_PENDING` | `governanceSettingsApi` only inspects browser client errors/sessions, not scoped B2B HMAC/API credentials; manual ops suffice for pilot #1 | **Engineering + Product** | Scoped client-credential table (`FORCE RLS`), hashed secrets, rotation expiry UI, and `Maker != Checker` audit tests |
| **Buyer Hotel PMS/ERP Integration Settings** (`buyer.settings.integrations`) | `INTEGRATION_PENDING` | Hotels can download CSV/PDF exports on Day 1; direct webhook/ERP sync needed within 30 days to remove manual accounting re-entry | **Engineering + Product + Vendor** | Encrypted per-tenant integration settings table + SSRF RFC1918 block tests + real customer webhook delivery log |
| **Operational Back-Office & Financial Reporting Extensions** (remaining `ADMIN` `NOT_AVAILABLE` e.g. `scheduled-exports`, `board-pack`, `recovery-ledger`, `preventive-actions`, `grievance-log`, `vendor-docs`) | `NOT_AVAILABLE` | Core `ADMIN` (`52/70`) already handles bookings, approvals, MFA, and payouts; automated board packs and scheduled exports reduce manual founder reporting post-pilot | **Product + Engineering** | PG16 keyset endpoints + lazy Light-Mode EN/TE/HI panels + Playwright E2E + zero PII leaks |
| **Buyer & Agency Self-Serve Operational Depth** (remaining `BUYER` `10` & `AGENCY` `9` non-wired items e.g. `purchase-orders`, `agreements`, `scorecards`, `templates`, `drafts`, `walkthrough`) | `NOT_AVAILABLE` / `STATIC_LOCAL` | Day-1 shifts run via wired booking/attendance/payout loop (`BUYER 58/68`, `AGENCY 60/69`); templates, PO matching, and scorecards eliminate repeat concierge setup | **Product + Engineering** | Strict role-own-scope (`403` cross-org) API + E2E coverage on real tenant fixtures |
| **Worker Self-Serve Retention & Upskill Surfaces** (remaining `WORKER` non-P0 `NOT_AVAILABLE` / `STATIC_LOCAL` items within `16` non-wired `WORKER` slots) | `NOT_AVAILABLE` / `STATIC_LOCAL` | All `32/32` wired `WORKER` screens work on `<1024px` mobile for pilot; remaining training/badge/reference/preference workflows boost 30-day retention | **Product + Engineering** | Mobile viewport `<1024px` (`360x800`) E2E pass + native `TE/HI` QA sign-off |
| **Core Public Lead-Intake & Legal Trust Pages** (`STATIC_LOCAL` subset of `PUBLIC` `33`: hotel/agency/worker inquiry intake, DPDP privacy notice, Terms, Grievance Officer disclosure) | `STATIC_LOCAL` | Brochure pages can exist statically for pilot sign-up; DPDP statutory disclosures & lead capture need live backend persistence & rate limiting within 30 days | **Legal-CA + Product + Engineering** | Legal/DPDP wording signed off; lead forms backed by CAPTCHA/rate-limited PG endpoint (zero static fake submission state) |

---

## 3. P2 — Multi-City Scale (Post-PMF Expansion)

**Exit Rule:** Explicitly de-scoped from Vizag pilot and 30-day stabilization. Build only after Vizag cohort proves repeat hotel bookings, clean GST/DBT closeout, and `VERIFIED > 0` on P0+P1.

| Workstream / Destination Group | Bucket Today | Multi-City Rationale & Scope | Exact Owner Type | Evidence Required to Mark Done |
|---|---|---|---|---|
| **Long-Tail `PUBLIC` Marketing, SEO & City Catalog** (remaining `STATIC_LOCAL` + `NOT_AVAILABLE` across `PUBLIC 0/33`, e.g. city landing pages, ROI calculators, hospitality sector playbooks, blog/case studies) | `STATIC_LOCAL` / `NOT_AVAILABLE` | Zero impact on pilot execution (`B2B` hotels & agencies onboard via direct sales/invites); needed for organic multi-city demand generation | **Product + Engineering** | Content sign-off, CSS gzip budget stays `<= 9,724 B`, `SECRETS=0`, zero unbacked claims in copy |
| **Multi-City Tenant Provisioning & Feature/Quota Orchestration** (`admin.tenants.provisioning`, `admin.tenants.rollouts`, `admin.tenants.quotas`, `admin.tenants.maintenance`, `admin.access.ip-rules`) | `NOT_AVAILABLE` | Single-city Vizag launch uses controlled DB provisioning; automated self-serve tenant/city rollout quotas and IP allowlists matter once onboarding multiple cities/chains | **Engineering + Product** | `Maker != Checker` + `X-MFA-Step-Up` enforced on all tenant/quota/maintenance mutations; PG16 multi-tenant RLS load tests |
| **Enterprise Multi-Property Chain Controls** (e.g. `buyer.venues.multi-property`, `buyer.venues.assets`, group-level consolidated billing/analytics) | `NOT_AVAILABLE` | Independent pilot hotels operate single venues; hospitality chains require parent-child property delegation across cities | **Product + Engineering** | Cross-property RBAC tests proving zero leakage between unrelated properties/tenants |
| **Southern/National Language Rollout (`TA`, `KN`) & Regional Content Parity** | `STATIC_LOCAL` / `NOT_AVAILABLE` | Vizag pilot relies on `EN/TE/HI`; Tamil (`TA`) and Kannada (`KN`) UI, DLT SMS, and WhatsApp packs block Chennai/Bengaluru scale, not Vizag | **Product + Vendor + Engineering** | Native `TA`/`KN` speaker QA + TRAI DLT regional template IDs approved |

---

## Non-Negotiable Backlog Governance Rules

1. **No Fake Status Promotions:** A destination stays `STUB` (`INTEGRATION_PENDING` / `STATIC_LOCAL` / `NOT_AVAILABLE`) until backend persistence, `FORCE RLS`, UI tests, and (where applicable) live vendor callbacks pass; `WIRED` stays `VERIFIED = 0` until real-rail verification succeeds.
2. **Respect UI & Security Ratchets:** Any P1/P2 PR touching frontend bundles must maintain `initialCssGzBytes <= 9,724 B`, `SECRETS = 0`, `GATES = 0`, `0 ON DELETE CASCADE`, and `0 VITE_*` secrets.
3. **Zero Scope Creep Into P0:** Engineering may **not** pull P2 (`PUBLIC` catalog, multi-city automation) ahead of clearing P0 real-money, CA/DPDP, and CI `GATE-A` blockers.
