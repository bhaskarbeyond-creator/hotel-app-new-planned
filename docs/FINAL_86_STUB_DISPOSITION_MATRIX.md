# Final 86 Stub Disposition Matrix (Batches 7-11)

Every destination that was NOT_AVAILABLE or INTEGRATION_PENDING at the start of Batch 7 (86 rows: 65 NOT_AVAILABLE + 21 INTEGRATION_PENDING) has exactly one disposition below.

Source of truth: `NAVIGATION_MANIFEST` (`src/navigation/manifest.ts`), `PENDING_BLUEPRINTS` (`engineering/blueprints/pendingBlueprints.ts`), and `scripts/check-not-available-promotion-ready.mjs`. The 5 PROMOTED rows were NOT_AVAILABLE before Batch 7 and are now WIRED. Post-Batch 7 census: WIRED 181/288, NOT_AVAILABLE 60, INTEGRATION_PENDING 21, STATIC_LOCAL 26, VERIFIED 0. Post-Batch 10 census: WIRED 194/288 (67.36%), NOT_AVAILABLE 47, INTEGRATION_PENDING 21, STATIC_LOCAL 26, VERIFIED 0. Reconciliation: 65 NOT_AVAILABLE in the 86-row set minus 18 promoted (5 + 9 + 3 + 1) = 47; 21 INTEGRATION_PENDING unchanged.

## Summary

| Disposition | Count |
|---|---:|
| `PROMOTED_BATCH7` | 5 |
| `PROMOTED_BATCH8` | 9 |
| `PROMOTED_BATCH9` | 3 |
| `PROMOTED_BATCH10` | 1 |
| `PROMOTED_BATCH11` | 3 |
| `PROMOTED_BATCH12` | 3 |
| `EXTERNAL_VENDOR_CREDENTIAL` | 12 |
| `NO_TABLE_BY_DESIGN` | 1 |
| `PUBLIC_STATIC_OR_CATALOG` | 11 |
| `FEATURE_HELD_PENDING_035` | 12 |
| `NO_PROD_WRITER` | 0 |
| `NEEDS_DECISION_OR_PRODUCT_WORK` | 26 |
| **Total** | **86** |

## Disposition definitions

- `PROMOTED_BATCH7`: live PG16.16 `app_runtime` proof, non-vacuous test, real panel, mounted in `BATCH7_MOUNTS`.
- `PROMOTED_BATCH8`: live PG16.16 `app_runtime` proof (`server/v4Batch8Proof.pg16.test.ts`, 9 destinations, 0 skips, 0 vacuous), real lazy panel, mounted in `BATCH8_MOUNTS`. Still `WIRED` / `UNVERIFIED`.
- `PROMOTED_BATCH12`: live PG16.16 `app_runtime` proof (`server/v4Batch12Proof.pg16.test.ts`, 3 destinations, `engineering/blueprints/batch12-proof.json`). Still `WIRED` / `UNVERIFIED`.
- `PROMOTED_BATCH11`: live PG16.16 `app_runtime` proof (`server/v4Batch11Proof.pg16.test.ts`, 3 destinations, `engineering/blueprints/batch11-proof.json`), real lazy panels mounted in `BATCH11_MOUNTS`. Still `WIRED` / `UNVERIFIED`.
- `PROMOTED_BATCH10`: live PG16.16 `app_runtime` proof (`server/v4Batch10Proof.pg16.test.ts`, 1 destination, 6 applicable checks pass + C3 CSRF N/A for a read-only route, 0 skips, 0 vacuous), real lazy panel mounted in `BATCH10_MOUNTS`. Still `WIRED` / `UNVERIFIED`.
- `EXTERNAL_VENDOR_CREDENTIAL`: blocked on an external vendor credential or vendor sign-off.
- `FEATURE_HELD_PENDING_035`: V4-08H.1 feature whose migration 035 is absent. Held.
- `NO_PROD_WRITER`: no production writer exists for the destination. Assigned to zero rows in this batch: every gate-free destination has a server or UI reference, so none qualified.
- `NO_TABLE_BY_DESIGN`: the destination is catalog-backed with no table by design.
- `PUBLIC_STATIC_OR_CATALOG`: public static, marketing, or catalog content with no write path.
- `NEEDS_DECISION_OR_PRODUCT_WORK`: an open human decision, a human sign-off, or proof/panel work not yet built. Nothing is promoted on this basis.

## Matrix

| # | Destination | Prior status | Readiness (pre-Batch 7) | External gates | Disposition | Reason |
|---:|---|---|---|---|---|---|
| 1 | `admin.approvals.inbox` | INTEGRATION_PENDING | — | — | `PROMOTED_BATCH11` | Batch 11: bound to the unified approvals queue `GET /api/v1/approvals/queue` and decide `POST /api/v1/approvals/:kind/:id/decide` in `server/unifiedApprovalsApi.ts`. Step-up `X-MFA-Step-Up` required for high-risk kinds; cross-org Maker≠Checker enforced. Shows the six unified kinds only. The muster `AdminApprovalsInboxPanel` was NOT bound (item shape differs). WIRED / UNVERIFIED. |
| 2 | `admin.approvals.payout-releases` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | RAZORPAY_NPCI_DBT_GATE, CA_ESCROW_RECONCILIATION_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 3 | `admin.approvals.history` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH11` | Batch 11: ADMIN-only, tenant-scoped, read-only keyset reader `GET /api/v1/approvals/history` over `unified_approval_decisions` (migration 030). Zero-PII projection, `limit` clamped to 100, `kind` filter. Lazy `V4AdminApprovalsHistoryPanel`. WIRED / UNVERIFIED. |
| 4 | `admin.finance.payout-batches` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | RAZORPAY_NPCI_DBT_GATE, CA_ESCROW_RECONCILIATION_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 5 | `admin.finance.dead-letter` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | RAZORPAY_NPCI_DBT_GATE, CA_ESCROW_RECONCILIATION_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 6 | `admin.finance.credit-notes` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | CA_SAC_TDS_SIGN_OFF | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human CA sign-off (CA_SAC_TDS_SIGN_OFF) required before promotion. Not a vendor credential. |
| 7 | `admin.disputes.preventive-actions` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 8 | `admin.compliance.retention` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 9 | `admin.compliance.vendor-docs` | INTEGRATION_PENDING | — | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 10 | `admin.governance.rbac-matrix` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 11 | `admin.governance.rls-register` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NO_TABLE_BY_DESIGN` | Catalog-backed by design (server/v4RlsPolicyVerifier.ts reads pg_class/pg_policies). Adding a table would duplicate the source of truth. DPDP sign-off still open. |
| 12 | `admin.governance.risk-register` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 13 | `admin.adapters.webhooks` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DLT_TEMPLATE_APPROVAL, EXTERNAL_PEN_TEST_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 14 | `admin.adapters.messaging` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DLT_TEMPLATE_APPROVAL, EXTERNAL_PEN_TEST_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 15 | `admin.adapters.payments` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | RAZORPAY_NPCI_DBT_GATE, CA_ESCROW_RECONCILIATION_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 16 | `admin.adapters.api-clients` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DLT_TEMPLATE_APPROVAL, EXTERNAL_PEN_TEST_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 17 | `admin.tenants.maintenance` | NOT_AVAILABLE -> WIRED | MISSING_EVIDENCE | — | `PROMOTED_BATCH12` | Batch 12: promoted to WIRED. ADMIN maintenance window on `wave_c_maintenance_versions` (FORCE RLS), If-Match CAS, proved on PG16.16 app_runtime (`server/v4Batch12Proof.pg16.test.ts`). |
| 18 | `admin.access.invitations` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `NEEDS_DECISION_OR_PRODUCT_WORK` | Batch 9 audit: `PreferenceControlShell` talks only to the local waveC binding client. No server writer exists. Not promotable. |
| 19 | `admin.access.audit-stream` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 20 | `admin.access.mfa-policy` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 21 | `admin.access.ip-rules` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 22 | `buyer.invoices.fy-schedule` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | CA_SAC_TDS_SIGN_OFF | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human CA sign-off (CA_SAC_TDS_SIGN_OFF) required before promotion. Not a vendor credential. |
| 23 | `buyer.invoices.gst-downloads` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | CA_SAC_TDS_SIGN_OFF | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human CA sign-off (CA_SAC_TDS_SIGN_OFF) required before promotion. Not a vendor credential. |
| 24 | `buyer.invoices.purchase-orders` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | CA_SAC_TDS_SIGN_OFF | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human CA sign-off (CA_SAC_TDS_SIGN_OFF) required before promotion. Not a vendor credential. |
| 25 | `buyer.invoices.credit-notes` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | CA_SAC_TDS_SIGN_OFF | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human CA sign-off (CA_SAC_TDS_SIGN_OFF) required before promotion. Not a vendor credential. |
| 26 | `buyer.invoices.payment-status` | INTEGRATION_PENDING | — | RAZORPAY_NPCI_DBT_GATE, CA_ESCROW_RECONCILIATION_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 27 | `buyer.disputes.new-case` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 28 | `buyer.disputes.sla-status` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 29 | `buyer.disputes.outcomes` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 30 | `buyer.disputes.appeals` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 31 | `buyer.compliance.safety` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 32 | `buyer.settings.integrations` | NOT_AVAILABLE -> WIRED | MISSING_EVIDENCE | — | `PROMOTED_BATCH12` | Batch 12: promoted to WIRED. ERP booking references on `wave_c_booking_link_versions` (FORCE RLS), `EXT-` reference validation, proved on PG16.16 app_runtime. |
| 33 | `buyer.settings.sessions` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH9` | Zero-PII session projection (no display_name); ActiveSessionsPanel mounted in BATCH9_MOUNTS; live PG16.16 proof batch9-sessions-proof.json 21/21 incl. C6 zero-PII. |
| 34 | `agency.crew.csv-import` | NOT_AVAILABLE -> WIRED | MISSING_EVIDENCE | — | `PROMOTED_BATCH12` | Batch 12: promoted to WIRED. Masked-alias roster import on `roster_import_batches` and `agency_standby_pool` (FORCE RLS), proved on PG16.16 app_runtime. |
| 35 | `agency.vault.licences` | INTEGRATION_PENDING | — | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 36 | `agency.vault.pf-esic` | INTEGRATION_PENDING | — | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 37 | `agency.vault.insurance` | INTEGRATION_PENDING | — | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 38 | `agency.onboarding.bank` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | RAZORPAY_NPCI_DBT_GATE, CA_ESCROW_RECONCILIATION_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 39 | `agency.onboarding.go-live` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 40 | `agency.settlements.summary` | INTEGRATION_PENDING | — | RAZORPAY_NPCI_DBT_GATE, CA_ESCROW_RECONCILIATION_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 41 | `agency.settlements.invoices` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | CA_SAC_TDS_SIGN_OFF | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human CA sign-off (CA_SAC_TDS_SIGN_OFF) required before promotion. Not a vendor credential. |
| 42 | `agency.settlements.holds` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | RAZORPAY_NPCI_DBT_GATE, CA_ESCROW_RECONCILIATION_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 43 | `agency.reliability.actions` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 44 | `agency.settings.sessions` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH9` | Zero-PII session projection (no display_name); ActiveSessionsPanel mounted in BATCH9_MOUNTS; live PG16.16 proof batch9-sessions-proof.json 21/21 incl. C6 zero-PII. |
| 45 | `worker.shift.captain` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH8` | Live PG16.16 app_runtime proof (9/9 in batch8 proof) + non-vacuous test + real panel; mounted in BATCH8_MOUNTS. |
| 46 | `worker.shift.checklist` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH8` | Live PG16.16 app_runtime proof (9/9 in batch8 proof) + non-vacuous test + real panel; mounted in BATCH8_MOUNTS. |
| 47 | `worker.shift.break-timer` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH8` | Live PG16.16 app_runtime proof (9/9 in batch8 proof) + non-vacuous test + real panel; mounted in BATCH8_MOUNTS. |
| 48 | `worker.earnings.statements` | INTEGRATION_PENDING | — | CA_SAC_TDS_SIGN_OFF | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human CA sign-off (CA_SAC_TDS_SIGN_OFF) required before promotion. Not a vendor credential. |
| 49 | `worker.earnings.overtime` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | CA_SAC_TDS_SIGN_OFF | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human CA sign-off (CA_SAC_TDS_SIGN_OFF) required before promotion. Not a vendor credential. |
| 50 | `worker.earnings.zero-fee` | INTEGRATION_PENDING | — | CA_SAC_TDS_SIGN_OFF | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human CA sign-off (CA_SAC_TDS_SIGN_OFF) required before promotion. Not a vendor credential. |
| 51 | `worker.earnings.status` | INTEGRATION_PENDING | — | RAZORPAY_NPCI_DBT_GATE, CA_ESCROW_RECONCILIATION_SIGN_OFF | `EXTERNAL_VENDOR_CREDENTIAL` | Blocked on an external vendor credential or sign-off (Razorpay/NPCI/DBT, DLT template approval, or external pen test). No credential in this sandbox; not faked. |
| 52 | `worker.earnings.history` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | CA_SAC_TDS_SIGN_OFF | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human CA sign-off (CA_SAC_TDS_SIGN_OFF) required before promotion. Not a vendor credential. |
| 53 | `worker.trust.badges` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH8` | Live PG16.16 app_runtime proof (9/9 in batch8 proof) + non-vacuous test + real panel; mounted in BATCH8_MOUNTS. |
| 54 | `worker.trust.documents` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 55 | `worker.trust.support` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 56 | `worker.schedule.offers` | INTEGRATION_PENDING | — | — | `PROMOTED_BATCH11` | Batch 11: reconciled with the H.2 standby-callouts surface, not duplicated. Uses `GET /api/v1/standby-callouts/offers/mine` and `POST /offers/:id/respond` (`server/standbyCalloutsApi.ts`), own-worker scoped, `workerFeePaise` 0. Lazy `V4WorkerStandbyOffersPanel`. WIRED / UNVERIFIED. |
| 57 | `worker.schedule.availability` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH8` | Live PG16.16 app_runtime proof (9/9 in batch8 proof) + non-vacuous test + real panel; mounted in BATCH8_MOUNTS. |
| 58 | `worker.schedule.past` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH10` | Batch 10: live PG16.16 `app_runtime` proof (`engineering/blueprints/batch10-past-proof.json`) on `GET /api/v1/final-ops/worker/past-shifts`; own-tenant and cross-tenant checks non-vacuous; zero PII; `workerFeePaise` 0. Mounted in `BATCH10_MOUNTS` via the `V4WorkerScheduleOpsPanel` past section. WIRED / UNVERIFIED. |
| 59 | `worker.schedule.cancellation` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH8` | Live PG16.16 app_runtime proof (9/9 in batch8 proof) + non-vacuous test + real panel; mounted in BATCH8_MOUNTS. |
| 60 | `worker.safety.emergency` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 61 | `worker.safety.check-in` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 62 | `worker.safety.training` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 63 | `worker.account.language` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH8` | Live PG16.16 app_runtime proof (9/9 in batch8 proof) + non-vacuous test + real panel; mounted in BATCH8_MOUNTS. |
| 64 | `worker.account.profile` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH8` | Live PG16.16 app_runtime proof (9/9 in batch8 proof) + non-vacuous test + real panel; mounted in BATCH8_MOUNTS. |
| 65 | `worker.account.notifications` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH8` | Live PG16.16 app_runtime proof (9/9 in batch8 proof) + non-vacuous test + real panel; mounted in BATCH8_MOUNTS. |
| 66 | `worker.account.data-copy` | NOT_AVAILABLE | EXTERNAL_CREDENTIAL_GATED | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 67 | `worker.account.devices` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `PROMOTED_BATCH9` | Zero-PII session projection (no display_name); ActiveSessionsPanel mounted in BATCH9_MOUNTS; live PG16.16 proof batch9-sessions-proof.json 21/21 incl. C6 zero-PII. |
| 68 | `worker.account.help` | NOT_AVAILABLE | MISSING_EVIDENCE | — | `FEATURE_HELD_PENDING_035` | V4-08H.1 feature held: its additive migration 035 is not present. Held, not weakened. Not promoted. |
| 69 | `public.overview.home` | INTEGRATION_PENDING | — | LEGAL_DPDP_PRIVACY_SIGN_OFF | `PUBLIC_STATIC_OR_CATALOG` | Public marketing/static/catalog copy with no write path. Legal/privacy copy review remains a pending gate. |
| 70 | `public.overview.cities` | INTEGRATION_PENDING | — | LEGAL_DPDP_PRIVACY_SIGN_OFF | `PUBLIC_STATIC_OR_CATALOG` | Public marketing/static/catalog copy with no write path. Legal/privacy copy review remains a pending gate. |
| 71 | `public.overview.zero-fee` | INTEGRATION_PENDING | — | LEGAL_DPDP_PRIVACY_SIGN_OFF | `PUBLIC_STATIC_OR_CATALOG` | Public marketing/static/catalog copy with no write path. Legal/privacy copy review remains a pending gate. |
| 72 | `public.hotels.overview` | INTEGRATION_PENDING | — | LEGAL_DPDP_PRIVACY_SIGN_OFF | `PUBLIC_STATIC_OR_CATALOG` | Public marketing/static/catalog copy with no write path. Legal/privacy copy review remains a pending gate. |
| 73 | `public.hotels.demo` | INTEGRATION_PENDING | — | LEGAL_DPDP_PRIVACY_SIGN_OFF | `PUBLIC_STATIC_OR_CATALOG` | Public marketing/static/catalog copy with no write path. Legal/privacy copy review remains a pending gate. |
| 74 | `public.agencies.overview` | INTEGRATION_PENDING | — | LEGAL_DPDP_PRIVACY_SIGN_OFF | `PUBLIC_STATIC_OR_CATALOG` | Public marketing/static/catalog copy with no write path. Legal/privacy copy review remains a pending gate. |
| 75 | `public.agencies.apply` | NOT_AVAILABLE | STATIC_LOCAL | LEGAL_DPDP_PRIVACY_SIGN_OFF | `PUBLIC_STATIC_OR_CATALOG` | Public marketing/static/catalog copy with no write path. Legal/privacy copy review remains a pending gate. |
| 76 | `public.security.architecture` | INTEGRATION_PENDING | — | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 77 | `public.security.audit` | INTEGRATION_PENDING | — | DPDP_LEGAL_SIGN_OFF, PILOT_ENTITY_INCORPORATION_GATE | `NEEDS_DECISION_OR_PRODUCT_WORK` | Human legal/DPDP sign-off and pilot entity incorporation required before promotion. |
| 78 | `public.pricing.overview` | INTEGRATION_PENDING | — | LEGAL_DPDP_PRIVACY_SIGN_OFF | `PUBLIC_STATIC_OR_CATALOG` | Public marketing/static/catalog copy with no write path. Legal/privacy copy review remains a pending gate. |
| 79 | `public.access.invite` | NOT_AVAILABLE | STATIC_LOCAL | LEGAL_DPDP_PRIVACY_SIGN_OFF | `PUBLIC_STATIC_OR_CATALOG` | Public marketing/static/catalog copy with no write path. Legal/privacy copy review remains a pending gate. |
| 80 | `public.access.support` | INTEGRATION_PENDING | — | LEGAL_DPDP_PRIVACY_SIGN_OFF | `PUBLIC_STATIC_OR_CATALOG` | Public marketing/static/catalog copy with no write path. Legal/privacy copy review remains a pending gate. |
| 81 | `public.access.status` | NOT_AVAILABLE | STATIC_LOCAL | LEGAL_DPDP_PRIVACY_SIGN_OFF | `PUBLIC_STATIC_OR_CATALOG` | Public marketing/static/catalog copy with no write path. Legal/privacy copy review remains a pending gate. |
| 82 | `buyer.disputes.patterns` | NOT_AVAILABLE | READY_FOR_INTEGRATION_PENDING | — | `PROMOTED_BATCH7` | Live PG16.16 app_runtime proof + non-vacuous test + real panel; mounted in BATCH7_MOUNTS. |
| 83 | `agency.reliability.metrics` | NOT_AVAILABLE | READY_FOR_INTEGRATION_PENDING | — | `PROMOTED_BATCH7` | Live PG16.16 app_runtime proof + non-vacuous test + real panel; mounted in BATCH7_MOUNTS. |
| 84 | `agency.reliability.variance` | NOT_AVAILABLE | READY_FOR_INTEGRATION_PENDING | — | `PROMOTED_BATCH7` | Live PG16.16 app_runtime proof + non-vacuous test + real panel; mounted in BATCH7_MOUNTS. |
| 85 | `worker.shift.summary` | NOT_AVAILABLE | READY_FOR_INTEGRATION_PENDING | — | `PROMOTED_BATCH7` | Live PG16.16 app_runtime proof + non-vacuous test + real panel; mounted in BATCH7_MOUNTS. |
| 86 | `worker.schedule.reminders` | NOT_AVAILABLE | READY_FOR_INTEGRATION_PENDING | — | `PROMOTED_BATCH7` | Live PG16.16 app_runtime proof + non-vacuous test + real panel; mounted in BATCH7_MOUNTS. |

## Notes

- Batch 8 census: WIRED 190/288, NOT_AVAILABLE 51, INTEGRATION_PENDING 21, STATIC_LOCAL 26, VERIFIED 0. Promoted signature 118 (Batch 1 32, 2 14, 3 35, 4 6, 5 11, 6 6, 7 5, 8 9).
- Remaining `NEEDS_DECISION_OR_PRODUCT_WORK` rows (gate-free, not yet promoted) need writer, reader, and section coverage checks before any promotion. Not promoted in Batch 8: admin.approvals.inbox/history, admin.tenants.maintenance, admin.access.invitations, buyer.settings.integrations/sessions, agency.crew.csv-import, agency.settings.sessions, worker.schedule.offers, worker.account.devices.
- The DPDP, CA, and pilot-entity gates are human sign-offs. They are not vendor credentials, so they are recorded as `NEEDS_DECISION_OR_PRODUCT_WORK`.
- `FEATURE_HELD_PENDING_035` is unchanged. Migration 035 is not added and no gate is weakened.
- RLS, RBAC, MFA, and Maker≠Checker are unchanged. `VERIFIED` stays 0.

## Batch 9 (3 promotions, zero-PII sessions)

Promoted: `buyer.settings.sessions`, `agency.settings.sessions`, `worker.account.devices`, all `WIRED` / `UNVERIFIED`, all mounted in `BATCH9_MOUNTS` with `ActiveSessionsPanel`. The session list no longer returns `display_name` (removed from the API type, the in-memory path, and the PG query). Proof: `server/v4Batch9Proof.pg16.test.ts` on live PG16.16 as `app_runtime`, 21/21 checks, 0 skips, 0 vacuous.

Census after Batch 9: WIRED 193/288 (67.01%), NOT_AVAILABLE 48, INTEGRATION_PENDING 21, STATIC_LOCAL 26, VERIFIED 0. Promoted signature 121 (Batch 1 32, 2 14, 3 35, 4 6, 5 11, 6 6, 7 5, 8 9, 9 3).

Still not promoted from the gate-free set (audit findings from Batch 9 stand):
- Registry-only or unmounted panels, no data binding: `admin.approvals.inbox`, `worker.schedule.offers`.
- No panel: `admin.approvals.history`, `admin.tenants.maintenance`.
- No writer: `buyer.settings.integrations`, `agency.crew.csv-import`, `admin.access.invitations`.
- `worker.schedule.past`: no seeded PG16 writer (excluded).

## Batch 10 (1 promotion, worker past shifts)

Promoted: `worker.schedule.past`, `WIRED` / `UNVERIFIED`, mounted lazily in `BATCH10_MOUNTS` with `initialSection="past"`. The reader is `GET /api/v1/final-ops/worker/past-shifts` (`server/v4FinalWorkerOpsApi.ts`). It is scoped to the caller's own worker and returns `workerFeePaise: 0`. Proof: `server/v4Batch10Proof.pg16.test.ts` on live PG16.16 as `app_runtime`, `engineering/blueprints/batch10-past-proof.json`: pass 6, fail 0, skips 0, vacuous 0. C3 (CSRF) is recorded as N/A because the route is read-only. N/A is not counted as a pass.

Census after Batch 10: WIRED 194/288 (67.36%), NOT_AVAILABLE 47, INTEGRATION_PENDING 21, STATIC_LOCAL 26, VERIFIED 0. Promoted signature 122 (Batch 1 32, 2 14, 3 35, 4 6, 5 11, 6 6, 7 5, 8 9, 9 3, 10 1).

Target was WIRED 198/288. Only +1 is honest this turn. The other four gate-free candidates are deferred:
- `admin.approvals.inbox`: the decide path requires step-up MFA through `server/unifiedApprovalsApi.ts`, and its item shape (muster, payout, credit, waiver) does not match the unified approvals queue. Not bound to `/api/v1/approvals/*` without an MFA-aware design.
- `worker.schedule.offers`: overlaps the H.2 standby-callouts surface (`server/standbyCalloutsApi.ts`, `offers/mine` and `offers/:id/respond`). Not claimed without reconciling with that surface.
- `admin.approvals.history`: no reader route. `unified_approval_decisions` (migration 030) is the only candidate ledger.
- `admin.tenants.maintenance`: no panel and no writer found in migrations.

The blocked rows from Batch 9 stand: `buyer.settings.integrations`, `agency.crew.csv-import`, `admin.access.invitations` (no writer).

## Batch 11 (3 promotions, approvals inbox and history, standby offers)

Promoted: `admin.approvals.inbox`, `admin.approvals.history`, `worker.schedule.offers`, all `WIRED` / `UNVERIFIED`, mounted lazily in `BATCH11_MOUNTS`.

- `admin.approvals.inbox`: `server/unifiedApprovalsApi.ts`, queue and decide. The decide request sends `decision`, `expectedRowVersion`, and `reason` in the JSON body, with `X-CSRF-Token` and, for high-risk kinds, `X-MFA-Step-Up`. The panel runs `POST /api/v1/auth/mfa/step-up` first and then decides. Migration 030 has a 7th kind, `POLICY_APPROVAL`, that `APPROVAL_KINDS` in code does not include, so the inbox does not show it.
- `admin.approvals.history`: ADMIN-only keyset reader over `unified_approval_decisions`. It is read-only, has zero PII, and clamps `limit` to 100. The proof's clamp check is weak: the ledger holds one row, so `limit=5000` returns 1 item and does not exercise the ≤100 bound. The bound is enforced by `server/keyset.ts`.
- `worker.schedule.offers`: reconciled with H.2. It uses the existing `offers/mine` and `offers/:id/respond` routes, not new ones. `workerFeePaise` is 0.

Proof: `server/v4Batch11Proof.pg16.test.ts` on live PG16.16 as `app_runtime`, `engineering/blueprints/batch11-proof.json`.

| Destination | Pass | Fail | N/A | Skips | Vacuous |
|---|---:|---:|---:|---:|---:|
| `admin.approvals.inbox` | 10 | 0 | 1 (C7 no fee field) | 0 | 0 |
| `admin.approvals.history` | 6 | 0 | 2 (C3 CSRF read-only; C7 no fee field) | 0 | 0 |
| `worker.schedule.offers` | 9 | 0 | 0 | 0 | 0 |

Census after Batch 11: WIRED 197/288 (68.40%), NOT_AVAILABLE 46, INTEGRATION_PENDING 19, STATIC_LOCAL 26, VERIFIED 0. Promoted signature 125 (Batch 1 32, 2 14, 3 35, 4 6, 5 11, 6 6, 7 5, 8 9, 9 3, 10 1, 11 3).

Still not promoted from the gate-free set:
- `admin.tenants.maintenance`: no panel and no writer found in migrations.
- No writer: `buyer.settings.integrations`, `agency.crew.csv-import`, `admin.access.invitations`.
- Disclosed for the merge: `server/v4Batch11Proof.pg16.test.ts` is not yet in the GATE-B exclude in `.github/workflows/ci.yml`. It is added on merge, as for earlier batches.

## Batch 12 (3 promotions, Wave C bindings: maintenance, ERP references, CSV import)

Promoted: `admin.tenants.maintenance`, `buyer.settings.integrations`, `agency.crew.csv-import`, all `WIRED` / `UNVERIFIED`, mounted lazily through `BATCH12_WAVE_C_ROLE` (role-scoped `LazyWaveCDestinationRoute`). Their manifest rows moved from `planned` to `wired`, with `legacyTabId` set.

- `admin.tenants.maintenance`: ADMIN. Backed by `wave_c_maintenance_versions` (FORCE RLS, one policy). Writes use `If-Match` as the current version (missing or malformed returns 409 `VERSION_REQUIRED`, mismatch returns 409 `STALE_VERSION`). The new version is current+1. The proof puts tenant A in MAINTENANCE, confirms tenant B is unaffected, and restores NORMAL.
- `buyer.settings.integrations`: BUYER. Backed by `wave_c_booking_link_versions` (FORCE RLS). Writes accept only `EXT-[A-Z0-9]{4,8}` references and return 422 `INVALID_EXTERNAL_REFERENCE` otherwise. A booking owned by another tenant returns 404, and the reference is not readable there.
- `agency.crew.csv-import`: AGENCY. Backed by `roster_import_batches` and `agency_standby_pool` (both FORCE RLS, one policy each). Stored aliases are masked only. Duplicate aliases return 409 `ROSTER_ALIAS_EXISTS`, and unmasked phone-like rows return 422. The roster carries no worker fee field.

Proof: `server/v4Batch12Proof.pg16.test.ts` on live PG16.16 as `app_runtime` (NOBYPASSRLS), `engineering/blueprints/batch12-proof.json`.

| Destination | Pass | Fail | N/A | Skips | Vacuous |
|---|---:|---:|---:|---:|---:|
| `admin.tenants.maintenance` | 8 | 0 | 1 (C7 no fee field) | 0 | 0 |
| `buyer.settings.integrations` | 8 | 0 | 0 | 0 | 0 |
| `agency.crew.csv-import` | 8 | 0 | 1 (C7 no fee field) | 0 | 0 |

Disclosed limits:
- In the maintenance cross-tenant check, tenant B has no window row, so its readback is `null`. The leak check still holds, because tenant A's MAINTENANCE state is asserted present immediately before it. Tenant B was not given its own seeded NORMAL row.
- The ₹0 worker fee check is N/A for the two rows that carry no fee field. N/A is not counted as a pass.
- `admin.access.invitations` is still not promoted. Its issue and revoke writer exists in `batch3Dispatch`, but the dispatch path ends in `fail(503,'PROVIDER_UNAVAILABLE')` after the invite check. That is an unwired external delivery step, so the row is blocked and not faked as WIRED.
- The earlier Batch 11 "not yet promoted" list is superseded. `admin.tenants.maintenance` and `buyer.settings.integrations` are now promoted. `agency.crew.csv-import` had no writer when Batch 11 was written and has one now.
- Browser touch-target measurement was not run. Playwright's browser is not in the sandbox cache, and downloads are outside the allowed hosts. The 44px rule reuses the Batch 11 class pattern, and `touchTargetViolations` stays 0.

Census after Batch 12: WIRED 200/288 (69.44%), NOT_AVAILABLE 43, INTEGRATION_PENDING 19, STATIC_LOCAL 26, VERIFIED 0. Promoted signature 128 (Batch 1 32, 2 14, 3 35, 4 6, 5 11, 6 6, 7 5, 8 9, 9 3, 10 1, 11 3, 12 3).

Reconciler: `buyer.settings.integrations` was listed under both Base and `037_batch1`. A single explicit winner rule (`Batch12/037_batch1`, preferred owner Base) resolves it, following the Base/H.2 and Batch 10 patterns. The reconciler reports 288/288 with 0 unresolved collisions.

## WORKER drawer-free mobile gap (recommendation, not implemented)

Status: 18 of 18 promoted WORKER destinations are unreachable below 1024px. WORKER has no `More` drawer, so the rail is the only way in and it is hidden on narrow screens.

Recommendation, for Arena #3 or the lead to decide. Do not weaken BP-03 or `selectors.ts` to fix this:
1. Add a WORKER bottom dock that lists the primary destinations (for example Shifts, Schedule, Offers, Account) as 44px tap targets. Overflow goes to an in-page sheet, not a drawer. This reuses the existing mobile dock plumbing already used for other roles, so it needs no new compiled utilities.
2. Keep the role gate as it is. The dock items come from `getVisibleRailModules('WORKER')`, so they cannot surface to other roles.
3. Add a 375px Playwright check for WORKER that asserts every promoted WORKER destination is reachable, and each target is at least 44px. Run it once browser tooling is available in CI, since it is not available in this sandbox.
4. Keep the fee rule: worker fee stays ₹0, with no new fee surfaces.

## Batch 13 (2 promotions, Wave C 038 worker rights)

Promoted: `worker.trust.conduct` and `worker.appeals.rights`, both `WIRED` / `UNVERIFIED`. They are backed by `ext038_ops_records` (FORCE RLS, `app_runtime` SELECT+INSERT only) and mounted through `BATCH13_WORKER_RIGHTS_ROLE` / `BATCH13_WORKER_RIGHTS_TAB` with `LazyV4ExtWorkerRightsPanel`. Both rows were C0 static copy. They moved out of the static set and the pending blueprint set, and out of `WAVE_C_STATIC_IDS`.

Proof: `server/v4Batch13Proof.pg16.test.ts` on live PG16.16 as `app_runtime`, `engineering/blueprints/batch13-proof.json`, 9/9 PASS per destination, 0 skips, 0 vacuous. Checks include own-tenant POST 201 with the row in the DB, cross-tenant leak 0, worker2 sees 0 of worker1's record, `workerFeePaise` 100 rejected with 422, fee fields nonzero 0, and PII keys 0.

Census after Batch 13: WIRED 202/288 (70.14%), NOT_AVAILABLE 43, INTEGRATION_PENDING 19, STATIC_LOCAL 24, VERIFIED 0. Promoted signature 130. Pending total 86.

Reconciler: two `Batch13/038_` winner rules. 288/288 covered, 0 unresolved, 0 unexpected winners.

Remaining WORKER STATIC_LOCAL rows, classified: `worker.shift.reporting`, `worker.scan.tips`, `worker.safety.guidelines`, `worker.safety.respect`. All four are C0 static copy with `approvalRef: PENDING_LEGAL_COPY_REVIEW`. Disposition: held on legal copy review. Not promotable by engineering. See `docs/REMAINING_88_CLOSURE_ROADMAP.md`.

Correction to earlier notes: the census after Batch 13 is IP 19 and SL 24, not IP 17 and SL 26.
