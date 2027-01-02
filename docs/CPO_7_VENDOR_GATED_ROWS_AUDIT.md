# CPO 7 VENDOR-GATED ROWS AUDIT (read-only)

Scope: forensic audit of the 7 VENDOR-BLOCKED INTEGRATION_PENDING rows at post-rebase state 917e5f88a4d38ed2e05fe5924b7d7eb25beb5c1f. This
change adds only this document and its exact-blob pin in scripts/audit-inherited-exact-blobs.json. Zero edits under src/, server/,
src/navigation/manifest.ts, or any frozen blob; nothing was promoted.

Base   : 917e5f88a4d38ed2e05fe5924b7d7eb25beb5c1f (origin/audit/v4-isolated-slices) Branch : arena/3171e3d4-hotel-app-new-planned Source :
docs/INTEGRATION_PENDING_19_TRIAGE.md (19-row split), docs/LAYERED_INTEGRATION_VERIFICATION_MATRIX.md (4 layers)

## 1. State of the 7 rows at 917e5f8

Census (src/navigation/manifest.ts, 288 destinations): WIRED 202 | NOT_AVAILABLE 43 | INTEGRATION_PENDING 19 | STATIC_LOCAL 24. The 19
pending = 12 code-blocked + 7 vendor-blocked. All 7 rows here stay INTEGRATION_PENDING; VERIFIED stays 0/288. All 7 have a mounted HTTP
route (server/index.ts:1392-1395 prefixes, :1404-1407 dispatch) and a mounted lazy UI panel (src/navigation/gm25Registry.ts): 19/19 present
on both counts (triage S1). PG16 read models exist: server/v4PendingAgencyApi.pg16.test.ts (8 routes),
server/v4PendingBuyerWorker.pg16.test.ts (14 routes). Local verdict: 7/7 READY (route mounted, offline + PG16 coverage green, no local
defect left). Promotion verdict: 7/7 BLOCKED, vendor-gated. Closing needs the staged live probe acceptance evidence in S4 plus the ticket
workstreams in S5. Nothing local can substitute for that.

## 2. Exact local behavior per row (post-917e5f8)

| Row | Route (mounted) | Exact local behavior | Offline mock coverage (measured) |
|---|---|---|---|
| buyer.invoices.payment-status | GET /api/v1/pending/buyer/invoices/payment-status (server/index.ts:1392, :1404) | read model over atithi_product_v1.gst_invoices, tenant-scoped, PG16-proven (triage:47) | server/v4PendingBuyerApi.test.ts route map :337, assertions :360 (10 pass / 0 fail); PG16 server/v4PendingBuyerWorker.pg16.test.ts |
| agency.settlements.summary | GET /api/v1/pending/agency/settlements/summary (server/index.ts:1394, :1406) | PG16-proven settlement read model (triage:48); route table server/v4PendingAgencyApi.ts:119-121, AGENCY+ADMIN | server/v4PendingAgencyApi.test.ts:415 (8 pass / 0 fail); PG16 server/v4PendingAgencyApi.pg16.test.ts:35 |
| worker.earnings.status | GET /api/v1/pending/worker/earnings/status (server/index.ts:1393, :1405) | read model over worker_payout_trackers, PG16-proven (triage:49); this exact path is the deployment unauth probe server/v4DeploymentSmokeCheck.ts:27 DEFAULT_UNAUTH_PROBE_PATH | server/v4PendingWorkerApi.test.ts:408, :479, :903 (11 pass / 0 fail); PG16 server/v4PendingBuyerWorker.pg16.test.ts:259 |
| agency.vault.pf-esic | GET /api/v1/pending/agency/vault/pf-esic (server/index.ts:1394, :1406) | FIX A: bucket EMPTY by construction. docTypes = [] binds '{}'::text[] into the kept predicate d.doc_type = ANY($3::text[]); LABOUR_LICENSE / GST_REG are deliberately NOT surfaced under a PF/ESIC heading (server/v4PendingAgencyApi.ts:795-825) | server/v4PendingAgencyApi.test.ts:446 PENDING-AGENCY-07, :528 fetch, :540 items == [], :545-546 no id/ref leak, :554 params[2] == [] ("must bind an empty allowlist, not drop the clause"); PG16 :32, :347 |
| agency.vault.licences | GET /api/v1/pending/agency/vault/licences | docTypes ['LABOUR_LICENSE','FSSAI','POLICE_VERIFICATION'], same handler block (server/v4PendingAgencyApi.ts:813-817); per-bucket containment, no cross-bucket rows | server/v4PendingAgencyApi.test.ts:239, :446; PG16 server/v4PendingAgencyApi.pg16.test.ts:33, :347 |
| agency.vault.insurance | GET /api/v1/pending/agency/vault/insurance | docTypes ['INSURANCE'] (server/v4PendingAgencyApi.ts:817) | server/v4PendingAgencyApi.test.ts:251, :446; PG16 server/v4PendingAgencyApi.pg16.test.ts:34, :347 |
| admin.compliance.vendor-docs | GET /api/v1/pending/admin/compliance/vendor-docs (server/index.ts:1395, :1407) | ADMIN-only; AGENCY is denied on this route (server/v4PendingAgencyApi.test.ts:194, :208-216) | server/v4PendingAgencyApi.test.ts:446 (vendor-docs leg); PG16 server/v4PendingAgencyApi.pg16.test.ts:36 |

### PF/ESIC Fix A, in full (the one real code fix on these rows)

server/v4PendingAgencyApi.ts:795-825, marker [PF-ESIC-BUCKET-CONTAINMENT] Fix A (forensic audit finding, zero schema change). The route
previously answered from ['LABOUR_LICENSE','GST_REG'], a semantic cross-bucket leak: a state licence and a tax registration are not
EPFO/ESIC labour-welfare evidence, and surfacing them under a PF/ESIC heading manufactures compliance proof that does not exist. Fix A keeps
the bound SQL predicate (d.doc_type = ANY($3::text[]), $3 = docTypes) instead of dropping the clause, so query shape, parameter binding ($3
docTypes, $4 fetchLimit, $5/$6 keyset cursor) and the fail-closed posture stay identical; re-enabling the bucket is a one-line data change
with no SQL rewrite and no way to accidentally widen tenant/actor scoping. Offline proof: server/v4PendingAgencyApi.test.ts:540 (data.items
deep-equals []), :545-546 (no doc id and no ref_masked leaks into the PF/ESIC payload), :554 (params[2] is []).

### Mounted-UI vault fix, in full

All 7 rows are mounted in the UI registry, so none is an orphan surface any more: src/navigation/gm25Registry.ts:11
admin.compliance.vendor-docs -> AdminComplianceVendorDocsPanel; :13 agency.vault.licences -> AgencyVaultLicencesPanel; :14
agency.vault.pf-esic -> AgencyVaultPfEsicPanel; :15 agency.vault.insurance -> AgencyVaultInsurancePanel; :21 buyer.invoices.payment-status
-> BuyerInvoicesPaymentStatusPanel; :22 agency.settlements.summary -> AgencySettlementsSummaryPanel; :25 worker.earnings.status ->
WorkerEarningsStatusPanel (panels under src/components/gm25/compliance/ and src/components/gm25/payments/).

## 3. Exact live-only residual risk, vendor rail, and external ticket

| Row | Live-only residual risk (cannot be closed locally) | Vendor rail | External ticket ref |
|---|---|---|---|
| buyer.invoices.payment-status | the bank/PSP answer to "has the money moved" (triage:47); NIC's 24-hour IRP cancellation window is a vendor rule (triage S4 item 4) | Razorpay / RazorpayX | docs/EXTERNAL_GATES_BURNDOWN_TICKETS.md S2 (RazorpayX live payouts) + S4 (GST IRP/GSP) + S7 (CA) |
| agency.settlements.summary | real settlement batch + bank statements, UTR timing (triage:48) | RazorpayX fund account | S2 + S7 |
| worker.earnings.status | live DBT confirmation + canonical UTR from the bank (triage:49) | RazorpayX DBT | S2 + S7 |
| agency.vault.pf-esic | accepted ECR / TRRN from EPFO, ESIC challan acceptance (triage:50); EPFO_ESIC_TRRN is not one of the 9 EXTERNAL_ADAPTER_KEYS, so invoke() throws instead of minting a synthetic TRRN (triage S4 item 3) | EPFO / ESIC portals | S5 (EPFO/ESIC Shram Suvidha) + S7 |
| agency.vault.licences | state labour-compliance portal validation, or a signed human attestation (triage:51) | State portals / CA | S3 (DigiLocker/eKYC) + S7. No state-labour-licence workstream exists: gap |
| agency.vault.insurance | insurer policy authenticity + cover confirmation (triage:52) | Insurer / broker API | No workstream exists: gap. Nearest is S7 (CA) |
| admin.compliance.vendor-docs | upstream validity of every agency statutory doc (triage:53) | EPFO/ESIC/state portals/insurer | S5 + S3 + S7 |

## 4. Staged live probe acceptance proof

Source: docs/LAYERED_INTEGRATION_VERIFICATION_MATRIX.md master matrix, "Minimal Staged Live Probe" and "Acceptance Evidence" columns, plus
triage S4.

- Integration 1, RazorpayX payouts (buyer.invoices.payment-status, agency.settlements.summary,
  worker.earnings.status): probe = 1 INR (100 paise) internal-staff canary DBT payout via ADMIN
  Maker != Checker + single-use X-MFA-Step-Up (age <= 300s), with 4 negative probes (401 bad HMAC,
  403 UNMAPPED_WEBHOOK_ACCOUNT, 409 PAYLOAD_FINGERPRINT_MISMATCH, 409 DUPLICATE_UTR). Acceptance = a
  signed canary UTR matching across payout_outbox, webhook_events, worker_payout_trackers and
  finance_worker_pay_terms (net_dbt_paise = '100', worker_fee_paise = '0') + bank receipt screenshot
  + FinOps/CA sign-off.
- Integration 5, EPFO/ESIC statutory (agency.vault.pf-esic + the PF/ESIC leg of
  admin.compliance.vendor-docs): probe = 1 test ECR/contribution dry-run export validated against the
  official EPFO/ESIC format validator + 1 low-headcount pilot cycle checked by the CA/compliance lead.
  Acceptance = clean validator pass output + masked TRRN/challan acknowledgement PDF (post-filing) +
  CA sign-off.
- Integration 3, DigiLocker/eKYC (agency.vault.licences + the identity leg of
  admin.compliance.vendor-docs): probe = 1 consented internal-staff eKYC fetch on staging with an
  authorized sandbox/partner account. Acceptance = zero-PII verification receipt (attestation ref only)
  + a DB query proving zero raw Aadhaar/PAN stored + signed DPO review.
- Integration 7, CA/DPDP/VAPT (the sign-off leg of all 7, and the only available acceptance route for
  agency.vault.insurance until an insurer ticket exists): probe = authorized staging VAPT scan +
  consent-withdrawal network audit (zero outbound trackers after withdrawal) + CA ledger walkthrough.
  Acceptance = 3 signed external PDFs (CA, DPO/DPDP, VAPT 0 Critical / 0 High), a DevTools HAR proving
  zero post-withdrawal trackers, and docs/CA_DPDP_VAPT_AUDIT_DOSSIER.md signed.
- Not-proven-offline boundary the probe must close: T3-03 proves a vendor rejection can never mutate our
  ledger and a cancelled invoice cannot be credited again, but the NIC 24-hour cancellation rule is
  live-only (triage S4 item 4).

## 5. External ticket artifact: exact reference and two coverage gaps

- The file named in the directive, EXTERNAL_TICKETS_DRAFT.md, does not exist in this worktree and
  appears nowhere in git history (git log --all -- docs/EXTERNAL_TICKETS_DRAFT.md returns nothing). The
  live artifact is docs/EXTERNAL_GATES_BURNDOWN_TICKETS.md (186 lines, baseline b378bb0, dated 02 Jan
  2027 IST, "SEND TODAY"); every ticket ref in this pack points there. Its 8 workstreams: S1 TRAI DLT,
  S2 RazorpayX live payouts, S3 DigiLocker/eKYC, S4 GST IRP/GSP, S5 EPFO/ESIC, S6 transactional email,
  S7 CA sign-off, S8A DPDP counsel/DPO, plus the founder closure rule at :181 ("no paper VERIFIED").
- Gap 1: no insurer/broker workstream exists, so agency.vault.insurance has no ticket to send. - Gap 2: no state labour-licence portal
workstream exists, so agency.vault.licences is only partially
  covered by S3/S7.
- Do not reuse docs/EXTERNAL_VENDOR_CUTOVER_PACK.md as current truth: it is stamped against a different
  workspace (tip a566f9a, /app/applet, no .git) and its "unmounted slice" claims predate this tree.

## 6. Measured offline results, honesty gates, and non-claims

Measured on this tree, offline, no database (node_modules/.bin/tsx <file>):
  server/v4ExternalMockContracts.test.ts        33 pass / 0 fail
  server/v4IntegrationPendingMatrix.test.ts       2 pass / 0 fail
  server/v4PendingAgencyApi.test.ts               8 pass / 0 fail
  server/v4PendingBuyerApi.test.ts               10 pass / 0 fail
  server/v4PendingWorkerApi.test.ts              11 pass / 0 fail

The 33-test offline vendor mock suite is tiered: TIER 0 honesty gates (T0-01 pins the 19-id set against drift, T0-02 asserts zero live
vendor credential exists in the process, T0-03 asserts every rail fails closed with zero outbound calls before a mock is attached), TIER 1
TRAI DLT, TIER 2 DigiLocker/eKYC, TIER 3 GST IRP, TIER 4 EPFO/ESIC, TIER 5 email invites. Rows here map to TIER 3 (buyer invoice leg), TIER
4 (agency.vault.pf-esic, T4-01..T4-05) and TIER 2 (licences identity leg). The RazorpayX rails behind the three payout rows are covered by
the separate RazorpayX dry-run and webhook contract suites listed in the layered matrix, not by this 5-tier suite. Explicit non-claims
(triage S5): no live vendor was contacted (every mock is 127.0.0.1); no row was promoted; no assertion was weakened to reach green;
src/navigation/manifest.ts was not edited.

## 7. Scope and reproduce

  node_modules/.bin/tsx server/v4ExternalMockContracts.test.ts
  node_modules/.bin/tsx server/v4IntegrationPendingMatrix.test.ts
  grep -n "PF-ESIC-BUCKET-CONTAINMENT" server/v4PendingAgencyApi.ts
  grep -n "agency.vault\|vendor-docs\|payment-status\|earnings.status" src/navigation/gm25Registry.ts
  grep -n "^## " docs/EXTERNAL_GATES_BURNDOWN_TICKETS.md

Scope statement: this commit changes exactly two paths, this document and scripts/audit-inherited-exact-blobs.json (one added pin entry).
Zero edits under src/, server/, db/, ui-kit/; src/navigation/manifest.ts is read-only here; no frozen blob is touched.
