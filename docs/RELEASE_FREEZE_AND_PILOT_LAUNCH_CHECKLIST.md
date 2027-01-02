> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before editing code. External sign-offs and `ta/kn` native QA remain `PENDING_PROVISION` / `PENDING_NATIVE_QA`.

# AtithiOps V4 — Release Freeze & 1-Hotel Pilot Launch Checklist

```json
{
  "name": "release-freeze-and-pilot-launch-checklist",
  "caveat": "BRANCH CAVEAT: Generated from a READ-ONLY static audit of stale origin/main (commit 5e29188), NOT audit/v4-isolated-slices. Zero application source files were modified and no runtime test execution is claimed. All external vendor/legal/tax/security sign-offs remain explicitly marked PENDING_PROVISION; live bank DBT payouts must remain fail-closed (PENDING PROVIDER CONFIRMATION / 503) until provisioned.",
  "auditMode": "READ_ONLY_STATIC_AUDIT",
  "snapshotRef": "origin/main (5e29188)",
  "pilotScope": {
    "targetDeployment": "Single isolated 5-star hotel pilot (1 Buyer Property, 1–2 Empaneled Agencies, ~50 Banquet Workers)",
    "hardInvariants": [
      "worker_fee_paise === 0 (₹0 worker fee forever; zero worker wallet; Direct Bank DBT only)",
      "Strict 4 roles ONLY (ADMIN, BUYER, AGENCY, WORKER) — reject SYSTEM or unknown roles",
      "PostgreSQL ENABLE + FORCE ROW LEVEL SECURITY on every tenant_id table under non-superuser app_runtime role",
      "Cross-org Maker != Checker + ADMIN X-MFA-Step-Up <= 300s (except worker SOS ack, which is immediate)",
      "Zero unmasked Aadhaar, PAN, OTP, phone, or UPI handle in DB, logs (server/logger.ts, server/v4PiiLogScrubber.ts), or error responses",
      "Light Mode only UI (0 dark:* classes) with >=44px mobile touch targets"
    ]
  },
  "releaseFreezePreConditions": {
    "phaseId": "RELEASE_FREEZE",
    "window": "T-48h to T-0 before Day 0 cutover",
    "goNoGoRule": "NO-GO if ANY automated CI gate fails, any schema drift exists, or any P0 defect remains open on live money/auth paths.",
    "automatedVerificationGates": [
      {
        "gateId": "FRZ-01",
        "title": "TypeScript, Unit & Domain Contracts",
        "command": "npx tsc --noEmit && npm test",
        "passCriteria": "0 TypeScript compiler errors; 100% pass across BigInt money, RBAC, QR bound tokens, and statutory calc tests",
        "repoRefs": [
          "package.json",
          "src/domain/domain.test.ts",
          "server/pilotOps.test.ts",
          "server/waveB.test.ts",
          "server/waveC.test.ts"
        ]
      },
      {
        "gateId": "FRZ-02",
        "title": "UI Rollout, GM25 Promotion & Pending Blueprint Safety Gates",
        "command": "node scripts/gm25-readiness-report.mjs && node scripts/gm25-promote-check.mjs && node scripts/check-ui-rollout-gates.mjs && node scripts/check-pending-blueprints.mjs",
        "passCriteria": "Zero NO_DARK_CLASS, NO_RAW_PII, or unverified VERIFIED violations; zero internal table/SQL names leaked in pendingPublicCopy.ts",
        "repoRefs": [
          "scripts/gm25-readiness-report.mjs",
          "scripts/gm25-promote-check.mjs",
          "scripts/check-ui-rollout-gates.mjs",
          "scripts/check-pending-blueprints.mjs",
          "src/navigation/pendingPublicCopy.ts"
        ]
      },
      {
        "gateId": "FRZ-03",
        "title": "Playwright Desktop (1280px) & Mobile (375px) + Axe-Core E2E Suite",
        "command": "npm run test:e2e",
        "passCriteria": "0 critical/serious axe violations, contrast >= 4.5:1, Light Mode only, >=44px mobile touch targets, zero horizontal overflow, ₹0 worker fee visibility",
        "repoRefs": [
          "e2e/smoke.spec.ts",
          "e2e/mobile.spec.ts",
          "e2e/gm25.pg16.spec.ts",
          "e2e/v4PanIndiaComplianceAndZeroFee.spec.ts",
          "e2e/v4PendingPublicCatalog.spec.ts"
        ]
      },
      {
        "gateId": "FRZ-04",
        "title": "PG16 Migration Order, FORCE RLS & Runtime Role Privilege Audit",
        "command": "npx tsx --test server/v4MigrationOrderGuard.test.ts server/v4RlsPolicyVerifier.test.ts server/pg.integration.test.ts",
        "passCriteria": "Strict monotonic migrations db/migrations/001..033j; every tenant table has ENABLE + FORCE RLS; app_runtime has rolsuper=false AND rolbypassrls=false",
        "repoRefs": [
          "server/v4MigrationOrderGuard.ts",
          "server/v4RlsPolicyVerifier.ts",
          "server/pg.integration.test.ts",
          "docs/FREEZE_NOTES_V14_48_4.md"
        ]
      },
      {
        "gateId": "FRZ-05",
        "title": "Production Container, Nginx Rate Limits & Restore Drill Dry-Run",
        "command": "bash deploy/staging/restore-drill.sh",
        "passCriteria": "Backup -> isolated PG16 restore -> migration integrity check completes within RTO; nginx api_limit and webhook access_log off verified",
        "repoRefs": [
          "deploy/staging/Dockerfile",
          "deploy/staging/docker-compose.staging.yml",
          "deploy/staging/nginx.conf",
          "deploy/staging/restore-drill.sh"
        ]
      }
    ],
    "originMainSnapshotHardeningBlockers": [
      {
        "blockerId": "BLK-HEALTH-01",
        "severity": "HIGH",
        "finding": "Unauthenticated GET /api/health (server/index.ts:528-563) leaks paymentMode, webhookSecretConfigured, dbMode, and PG version() string, and returns HTTP 200 even when !activePgPool; shutdownController.isReady() from server/v4GracefulShutdown.ts is not yet wired.",
        "requiredBeforeProdTraffic": "Split /api/health/live (200 {status:'ok'}) vs /api/health/ready (503 when draining or DB unhealthy) with zero env/DB-version metadata in anonymous response."
      },
      {
        "blockerId": "BLK-ROLE-01",
        "severity": "HIGH",
        "finding": "GET /api/payouts/reconcile (server/index.ts:2107) still includes 'SYSTEM' in requireRoles(..., ['ADMIN', 'SYSTEM']) despite strict 4-role policy.",
        "requiredBeforeProdTraffic": "Remove 'SYSTEM' from allowlist so only tenant-authenticated 'ADMIN' (with audit logging) accesses payout reconciliation."
      },
      {
        "blockerId": "BLK-MONEY-SQL-01",
        "severity": "HIGH",
        "finding": "P0 Number(*_paise) casts & float GST/split sites remain in server/webhooks.ts, server/waveEApi.ts, server/pgRepositories.ts, and server/invoicePdf.ts, plus template SQL in SET LOCAL ROLE (productPgRepository.ts) and interval literal (waveIApi.ts).",
        "requiredBeforeProdTraffic": "Clear P0 queue in v4_pack_sql_money_ratchet_priority_queue.json or lock release scope strictly to validated BigInt/parameterized paths."
      },
      {
        "blockerId": "BLK-L10N-01",
        "severity": "MEDIUM",
        "finding": "src/i18n/index.tsx on origin/main (5e29188) wires live UI dictionaries only for en/te/hi (ta/kn exist in src/domain/gm25/gm25L10nKeys.ts only).",
        "requiredBeforeProdTraffic": "Restrict Day 0-7 single-hotel pilot UI to EN/TE/HI region unless ta/kn bundles are wired and native-reviewed."
      }
    ]
  },
  "day0Cutover": {
    "phaseId": "DAY_0_CUTOVER",
    "window": "T-4h to T+2h (Go-Live Cutover Day)",
    "goNoGoCriteria": "Zero unhandled 5xx in synthetic smoke, DB role verified non-superuser, all secrets injected via runtime secret manager (zero values in git/.env files), MAINTENANCE_MODE flips false cleanly.",
    "checklist": [
      {
        "stepId": "D0-01",
        "task": "Freeze deploy commit SHA and verify clean Vite production bundle excludes server-only deps (pg, pino, @cantoo/pdf-lib)",
        "verification": "npm run clean && npm run build && node scripts/check-ui-rollout-gates.mjs",
        "repoRefs": [
          "package.json",
          "scripts/check-ui-rollout-gates.mjs"
        ]
      },
      {
        "stepId": "D0-02",
        "task": "Take pre-cutover PG16 snapshot backup and confirm WAL archiving is healthy before applying migrations 001..033j",
        "verification": "Confirm migration count and hash continuity match db/migrations/ and server/v4MigrationOrderGuard.ts",
        "repoRefs": [
          "db/migrations/033j_gm25_tenant_unique_and_ledger_guards.sql",
          "server/v4MigrationOrderGuard.ts",
          "deploy/staging/restore-drill.sh"
        ]
      },
      {
        "stepId": "D0-03",
        "task": "Inject distinct >=32-byte server secrets via secret manager (SESSION_SECRET, PRODUCT_SESSION_SECRET, INTERNAL_API_TOKEN, QR_SIGNING_SECRET, SERVER_KYC_PEPPER, OVERRIDE_SIGNING_SECRET, OTP_HMAC_SECRET) and set REQUIRE_DURABLE_WEBHOOK_STORE=true",
        "verification": "Confirm PAYMENT_PROVIDER=MOCK_SANDBOX (or fail-closed until Day 7 / EXT-01 RazorpayX approval); leave RAZORPAYX_* unset if RazorpayX not yet signed off",
        "repoRefs": [
          ".env.example",
          "deploy/staging/staging.env.example",
          "docs/FREEZE_NOTES_V14_48_4.md"
        ]
      },
      {
        "stepId": "D0-04",
        "task": "Provision Pilot Tenant A, Hotel Property A, Venue Geofence Config, and distinct BUYER / AGENCY / WORKER / ADMIN pilot accounts; enroll ADMIN MFA",
        "verification": "ADMIN completes /api/v1/auth/mfa/enroll/start + confirm; verify zero shared accounts violating Maker != Checker",
        "repoRefs": [
          "server/productApi.ts",
          "server/waveOApi.ts",
          "server/waveUApi.ts"
        ]
      },
      {
        "stepId": "D0-05",
        "task": "Verify Agency pre-event statutory records (masked UAN/ESIC/TRRN, PSARA/FSSAI/Insurance expiry) uploaded with zero raw Aadhaar/PAN",
        "verification": "GET agency compliance docs returns masked references only; expired docs fail closed from clearing shift dispatch",
        "repoRefs": [
          "docs/GM25_PILOT_RUNBOOK.md",
          "server/waveCApi.ts",
          "server/v4AgencyComplianceExpiryEngine.ts"
        ]
      },
      {
        "stepId": "D0-06",
        "task": "Flip MAINTENANCE_MODE=false (server/waveRApi.ts:250), verify readiness probe, and execute post-deploy read-only security smoke (unauthenticated GET /api/v1/me -> 401; missing CSRF POST -> 403; cross-tenant read -> 403/404)",
        "verification": "Structured Pino logs (server/logger.ts) confirm zero leaked cookies, tokens, or PII across all requests",
        "repoRefs": [
          "server/index.ts",
          "server/waveRApi.ts",
          "server/logger.ts",
          "server/v4PiiLogScrubber.ts"
        ]
      }
    ]
  },
  "day1ShadowMuster": {
    "phaseId": "DAY_1_SHADOW_MUSTER",
    "window": "First Live Banquet Shift (Parallel Paper + Digital Shadow Run)",
    "goNoGoCriteria": "100% headcount reconciliation between physical gate register and digital muster; zero live bank disbursement triggered (payout trackers stay SCHEDULED_SANDBOX / PENDING PROVIDER CONFIRMATION); zero double attendance on offline replay.",
    "checklist": [
      {
        "stepId": "D1-01",
        "task": "Confirm shadow payout safety posture before shift ingress",
        "verification": "PAYMENT_PROVIDER stays in sandbox/manual accounting mode; UI settlement views display PENDING PROVIDER CONFIRMATION banner and ₹0 worker fee guarantee",
        "repoRefs": [
          "docs/GM25_PILOT_RUNBOOK.md",
          "docs/STAGING_READINESS_CHECKLIST.md",
          "src/views/ProductShellView.tsx"
        ]
      },
      {
        "stepId": "D1-02",
        "task": "Verify Worker mobile boot & QR gate clock-in/out on physical low-end Android at hotel basement gate (375px viewport)",
        "verification": "Bound v3 gate QR token validates venue geometry and 15-minute (900_000 ms) expiry; expired or replayed token fails closed 401/409",
        "repoRefs": [
          "src/components/QrCameraScannerPanel.tsx",
          "src/domain/geoLocation.ts",
          "docs/ANDROID_FIELD_QA_AND_OFFLINE_SYNC_PLAYBOOK.md"
        ]
      },
      {
        "stepId": "D1-03",
        "task": "Execute >15-minute basement offline outage & reconnect sync drill",
        "verification": "Scans queue in IndexedDB via offlineActionQueue / gm25SyncEngine with CSPRNG idempotencyKey; scans >15m escalate to SupervisorSignOffPad with strict supervisor_user_id !== worker_user_id; reconnect produces zero duplicate muster records",
        "repoRefs": [
          "src/domain/offlineActionQueue.ts",
          "src/domain/gm25/gm25SyncEngine.ts",
          "src/components/SupervisorSignOffPad.tsx",
          "docs/GM25_PILOT_RUNBOOK.md"
        ]
      },
      {
        "stepId": "D1-04",
        "task": "Verify standby replacement dispatch & optimistic CAS race guard on no-shows",
        "verification": "Two concurrent coordinators swapping the same seat resolve 1 winner + 1 HTTP 409 VERSION_MISMATCH; incoming replacement shows workerConsentRecorded === true",
        "repoRefs": [
          "server/standbyReplacementApi.ts",
          "src/components/StandbyReplacementsPanel.tsx",
          "docs/GM25_PILOT_RUNBOOK.md"
        ]
      },
      {
        "stepId": "D1-05",
        "task": "Execute dual-control end-of-shift muster closure and compare 1:1 against hotel supervisor paper log",
        "verification": "verified_worked + approved_no_show_unfilled + swapped_out_replaced === scheduled_headcount; Buyer/Admin checker != Agency maker; hash chain appended to gm25_event_ledger_chain",
        "repoRefs": [
          "src/components/BuyerMusterPanel.tsx",
          "server/waveBApi.ts",
          "server/gm25/gm25CanonicalSchema.ts",
          "docs/GM25_PILOT_RUNBOOK.md"
        ]
      },
      {
        "stepId": "D1-06",
        "task": "Verify Worker SOS immediate alert SLA (zero MFA delay) and ₹0 fee Direct-DBT earnings clarity",
        "verification": "Worker POST /api/v1/safety/sos creates event immediately without MFA prompt; WorkerMyShiftPanel & earnings view display ₹0 worker fee cleanly in EN/TE/HI",
        "repoRefs": [
          "server/safetySosApi.ts",
          "src/components/WorkerMyShiftPanel.tsx",
          "src/components/SafetySosIncidentsPanel.tsx"
        ]
      }
    ]
  },
  "day7FirstDbtPayoutReconciliation": {
    "phaseId": "DAY_7_FIRST_DBT_PAYOUT_RECONCILIATION",
    "window": "First Weekly Commercial Billing & Worker DBT Settlement Cycle",
    "goNoGoCriteria": "Live automated RazorpayX / bank disbursement remains BLOCKED (NO-GO) unless EXT-01 (RazorpayX secrets + webhook HMAC), EXT-02 (EPFO/ESIC), EXT-05 (CA GST/TCS/TDS), and EXT-06 (DPDP/DPO) are signed off; until then settle via CA-verified manual direct-bank NEFT/IMPS batch keeping digital records clearly labeled PENDING PROVIDER CONFIRMATION.",
    "checklist": [
      {
        "stepId": "D7-01",
        "task": "Validate statutory pre-payout compliance hold & M3 suppression",
        "verification": "Agency EPFO TRRN + ESIC challan period verified (fail-closed if PENDING_PROVIDER_CONFIRMATION or expired); aggregate agency scorecards uphold k >= 5 distinct-worker M3 guard",
        "repoRefs": [
          "server/gm25/gm25EpfoEsicAdapter.ts",
          "server/v4WorkerReliabilityScorer.ts",
          "docs/M3_DISTINCT_WORKER_AUDIT.md"
        ]
      },
      {
        "stepId": "D7-02",
        "task": "Run GST 18% invoice, Rule 46 serial, TDS/TCS, and BigInt ledger tie-out",
        "verification": "Rule 46 serial <= 16 chars unique; intra-state CGST 9% + SGST 9% or inter-state IGST 18% exact integer paise; totalNetPayablePaise === taxable + gst - tds; credit/debit notes additive only (never mutate issued invoice)",
        "repoRefs": [
          "server/waveEApi.ts",
          "server/invoicePdf.ts",
          "server/hospitalityDomainRules.test.ts",
          "docs/CA_GST_TCS_TDS_SIGNOFF_QUESTIONNAIRE.md"
        ]
      },
      {
        "stepId": "D7-03",
        "task": "Enforce Direct-Bank DBT only, bank account/IFSC masking, and permanent worker_fee_paise = 0 invariant",
        "verification": "100% of worker_payout_trackers & payout_outbox rows pass worker_fee_paise === 0, zero WALLET channel rows, masked bank last-4 / VPA only",
        "repoRefs": [
          "server/v4BankUpiValidationGuard.ts",
          "server/waveSApi.ts",
          "db/migrations/033i_gm25_tables_and_rls.sql"
        ]
      },
      {
        "stepId": "D7-04",
        "task": "Dual-control Payout Release Governance (Maker != Checker + fresh X-MFA-Step-Up <= 300s)",
        "verification": "Distinct ADMIN checker approves queued payout release after MFA step-up <= 300s; self-approval and >300s or replayed MFA token fail closed 403/409",
        "repoRefs": [
          "server/unifiedApprovalsApi.ts",
          "server/gm25/gm25AtomicSettlementService.ts",
          "docs/RBAC_TENANT_IDOR_TEST_PACK.md"
        ]
      },
      {
        "stepId": "D7-05",
        "task": "Inspect Outbox, Dead-Letter Queue & UTR Reconciliation Health before & after cycle",
        "verification": "GET /api/payouts/reconcile & GET /api/v1/final-views/admin/utr-reconciliation report: deadLetterCount === 0, ambiguousOutcomeCount === 0, missingUtrCount === 0, staleLeaseCount === 0, unmatchedWebhookCount === 0",
        "repoRefs": [
          "server/index.ts",
          "server/payoutWorker.ts",
          "server/waveNApi.ts",
          "server/waveJApi.ts",
          "docs/OBSERVABILITY_SLO_AND_ALERTING_SPEC.md"
        ]
      },
      {
        "stepId": "D7-06",
        "task": "Verify Webhook Idempotency & Replay Quarantine Protection",
        "verification": "Duplicate callback with identical utr_reference + payload_sha256 hits ON CONFLICT DO NOTHING idempotently; digest mismatch triggers 409 PAYLOAD_FINGERPRINT_MISMATCH and holds row for manual finance review",
        "repoRefs": [
          "server/webhooks.ts",
          "docs/GM25_PILOT_RUNBOOK.md",
          "docs/OBSERVABILITY_SLO_AND_ALERTING_SPEC.md"
        ]
      }
    ]
  },
  "rollbackSla": {
    "targets": {
      "seV1ContainmentSla": "<= 5 minutes (enable MAINTENANCE_MODE=true + pause outbound payout worker dispatch)",
      "applicationRollbackRto": "<= 15 minutes (redeploy previous immutable release digest + graceful drain stop_grace_period: 15s)",
      "databasePointInTimeRecoveryRto": "<= 30 minutes (verified against deploy/staging/restore-drill.sh)",
      "financialLedgerRpo": "0 minutes / ZERO data loss (append-only triggers + synchronous PG commit)"
    },
    "automaticAbortAndRollbackTriggers": [
      {
        "triggerId": "RBK-01",
        "condition": "ANY tenant isolation / RLS failure, DB_ROLE_UNSAFE (503), or cross-tenant row visibility",
        "action": "Immediate SEV-1 page + flip MAINTENANCE_MODE=true; restore/patch forward before resuming traffic"
      },
      {
        "triggerId": "RBK-02",
        "condition": "dead_letter_count >= 1 (1m), ambiguous_outcome_count >= 1 (SUBMISSION_UNKNOWN_QUARANTINED), missing_utr_count >= 1 (2m), stale_lease_count >= 1, or webhook PAYLOAD_FINGERPRINT_MISMATCH (409)",
        "action": "Immediate SEV-1 payout dispatch freeze; quarantine batch in PENDING PROVIDER CONFIRMATION; never blind-retry quarantined payouts"
      },
      {
        "triggerId": "RBK-03",
        "condition": "5xx burn rate >= 14.4x over 5m/1h OR QR gate availability < 99.5% during shift ingress",
        "action": "Revert app container to prior immutable release image and fall back hotel gate to signed paper shadow roster + >15m supervised recovery workflow"
      }
    ],
    "criticalDatabaseSafetyRule": {
      "warning": "NEVER execute db/rollback.sql against a live staging or pilot production database!",
      "reason": "Audit of db/rollback.sql (lines 1-69) confirms it executes DROP TRIGGER, DROP TABLE, and DROP SCHEMA atithi_v14 CASCADE-free teardown intended strictly for ephemeral clean dev environments—running it in production destroys immutable payout, journal, attendance, and QR audit history.",
      "canonicalProductionProcedure": "Additive forward-only migrations or app flag rollback (MAINTENANCE_MODE=true) only; preserve all rows in gm25_event_ledger_chain, gm25_webhook_idempotency, gm25_supervised_offline_recoveries, and atithi_v14.payout_outbox per docs/GM25_PILOT_RUNBOOK.md Section 7."
    }
  },
  "governanceAndExternalSignOffPlaceholders": [
    {
      "signOffId": "EXT-SIGNOFF-DPDP",
      "domain": "DPDP Act 2023 Compliance & DPO Sign-Off",
      "status": "PENDING_PROVISION",
      "ownerRole": "Legal Counsel & Appointed Data Protection Officer (DPO)",
      "requiredArtifacts": [
        "Published DPO contact details and localized privacy notice version (dpdp-2026.1) for public.security.dpdp",
        "Consent grant/withdrawal propagation verification on atithi_product_v1.dpdp_consents & POST /api/v1/safety/dpdp/requests",
        "DSAR export/erasure 30-day statutory SLA dry-run & 8-category log PII redaction audit (server/v4PiiLogScrubber.ts)"
      ],
      "repoRefs": [
        "docs/STAGING_READINESS_CHECKLIST.md",
        "server/safetySosApi.ts",
        "server/v4PiiLogScrubber.ts"
      ]
    },
    {
      "signOffId": "EXT-SIGNOFF-CA",
      "domain": "Chartered Accountant (CA) GST / TCS / TDS Sign-Off",
      "status": "PENDING_PROVISION",
      "ownerRole": "Licensed Indian Chartered Accountant + Finance Controller",
      "requiredArtifacts": [
        "Written sign-off on docs/CA_GST_TCS_TDS_SIGNOFF_QUESTIONNAIRE.md",
        "Confirmed SAC code (998519 / 998599 vs 998513), intra-state CGST+SGST vs inter-state IGST, and Rule 46 sequential serial format",
        "Confirmed CGST Sec 52 TCS 0.5% (GSTR-8) + Income-tax Act 2025 §393 TDS 0.1% / ₹5L HUF threshold & GST ₹40L Razorpay Route eligibility",
        "Written confirmation of RBI PPI exemption posture (₹0 worker fee, direct bank DBT, zero worker wallet)"
      ],
      "repoRefs": [
        "docs/CA_GST_TCS_TDS_SIGNOFF_QUESTIONNAIRE.md",
        "server/waveEApi.ts",
        "server/invoicePdf.ts",
        "src/domain/paymentProvider.ts"
      ]
    },
    {
      "signOffId": "EXT-SIGNOFF-VAPT",
      "domain": "External CERT-In Empaneled VAPT / Penetration Test Sign-Off",
      "status": "PENDING_PROVISION",
      "ownerRole": "CERT-In Empaneled External Security Vendor + CISO/Security Lead",
      "requiredArtifacts": [
        "Executed OWASP ASVS L2 / API Top 10 engagement scoped by v4_pack_vapt_pentest_scope_and_checklist.json",
        "Zero open Critical (24h SLA) or High (7d SLA) findings on auth/MFA step-up, CSRF/Origin, RLS tenant isolation, BigInt money, webhooks, or QR tokens",
        "Signed clean VAPT attestation certificate"
      ],
      "repoRefs": [
        "v4_pack_vapt_pentest_scope_and_checklist.json",
        "docs/RBAC_TENANT_IDOR_TEST_PACK.md"
      ]
    },
    {
      "signOffId": "EXT-SIGNOFF-BANKING",
      "domain": "Razorpay Standard Payments & RazorpayX Payout Banking",
      "status": "PENDING_PROVISION",
      "ownerRole": "Finance Ops + Banking Partner Compliance",
      "requiredArtifacts": [
        "Production RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_PAYMENTS_WEBHOOK_SECRET, RAZORPAY_WEBHOOK_TENANT_MAP",
        "Production RAZORPAYX_KEY_ID, RAZORPAYX_KEY_SECRET, RAZORPAYX_ACCOUNT_NUMBER, RAZORPAY_WEBHOOK_SECRET",
        "Verified live penny-drop / NEFT-IMPS-UPI webhook HMAC round-trip and UTR reconciliation receipt"
      ],
      "repoRefs": [
        ".env.example",
        "server/webhooks.ts",
        "server/payoutWorker.ts",
        "docs/STAGING_READINESS_CHECKLIST.md"
      ]
    },
    {
      "signOffId": "EXT-SIGNOFF-STATUTORY-APIS",
      "domain": "EPFO TRRN / ESIC Challan & DigiLocker / Setu / Surepass KYC-KYB",
      "status": "PENDING_PROVISION",
      "ownerRole": "Statutory Compliance Lead + Agency Onboarding Ops",
      "requiredArtifacts": [
        "EPFO_ESIC_API_ENDPOINT, EPFO_ESIC_API_TOKEN, EPFO_ESIC_CLIENT_ID provisioned & verified CHALLAN_CLEARED receipt",
        "KYC/KYB provider credentials (if automated eKYC enabled; otherwise masked manual verification documented)"
      ],
      "repoRefs": [
        "server/gm25/gm25EpfoEsicAdapter.ts",
        "docs/GM25_PILOT_RUNBOOK.md",
        "docs/STAGING_READINESS_CHECKLIST.md"
      ]
    },
    {
      "signOffId": "EXT-SIGNOFF-MESSAGING-FIELD-QA",
      "domain": "WhatsApp / MSG91 DLT Templates, Native 5-Locale Review & Physical Android Field QA",
      "status": "PENDING_PROVISION",
      "ownerRole": "Messaging Ops, Regional Language Leads & Field QA Lead",
      "requiredArtifacts": [
        "Approved DLT PE-ID & templates + WHATSAPP_* / OTP secrets verified at >=99% delivery",
        "Completed physical low-end Android field sign-off using docs/ANDROID_FIELD_QA_AND_OFFLINE_SYNC_PLAYBOOK.md (375px te/hi script legibility, dim-hall QR scan, airplane-mode reconnect dedupe)",
        "Wire ta/kn into src/i18n/index.tsx before expanding beyond EN/TE/HI region"
      ],
      "repoRefs": [
        "docs/ANDROID_FIELD_QA_AND_OFFLINE_SYNC_PLAYBOOK.md",
        "src/i18n/index.tsx",
        "src/domain/gm25/gm25L10nKeys.ts"
      ]
    }
  ]
}
```
