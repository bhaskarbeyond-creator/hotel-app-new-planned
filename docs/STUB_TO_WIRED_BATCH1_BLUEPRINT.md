> **⚠️ STALE BASELINE CAVEAT (origin/main `5e29188`):** Generated read-only from Google AI Studio `/apps/`, which reads stale `origin/main` (`5e29188`), NOT active integration branch `audit/v4-isolated-slices`. Verify exact paths, routes, and DB tables against `audit/v4-isolated-slices` before promoting any destination. Target promotion state is `WIRED` (NEVER `VERIFIED`).

# AtithiOps V4 — `STUB → WIRED` Batch 1 Blueprint

- **Audit Mode:** READ_ONLY_STATIC_AUDIT
- **Target State:** WIRED
- **Counts:** `INTEGRATION_PENDING=35`, `STATIC_LOCAL=26`, `HIGHEST_ROI_NOT_AVAILABLE=16`

## 1. External Credential Blockers (Hold Honestly — Never Fake `WIRED`)

```json
{
  "RAZORPAY_LIVE_CHECKOUT": {
    "envVars": [
      "RAZORPAY_KEY_ID",
      "RAZORPAY_KEY_SECRET",
      "RAZORPAY_PAYMENTS_WEBHOOK_SECRET",
      "RAZORPAY_WEBHOOK_TENANT_MAP"
    ],
    "honestFallback": "503 PROVIDER_UNCONFIGURED / PENDING_PROVIDER_CONFIRMATION"
  },
  "RAZORPAYX_PAYOUT_BANKING": {
    "envVars": [
      "RAZORPAYX_KEY_ID",
      "RAZORPAYX_KEY_SECRET",
      "RAZORPAYX_ACCOUNT_NUMBER",
      "RAZORPAY_WEBHOOK_SECRET"
    ],
    "honestFallback": "503 / RazorpayXSandboxAdapter disabled (PENDING_EXTERNAL_RAZORPAYX)"
  },
  "EPFO_ESIC_STATUTORY": {
    "envVars": [
      "EPFO_ESIC_API_ENDPOINT",
      "EPFO_ESIC_API_TOKEN",
      "EPFO_ESIC_CLIENT_ID"
    ],
    "honestFallback": "503 PROVIDER_UNCONFIGURED with PENDING_PROVIDER_CONFIRMATION (server/gm25/gm25EpfoEsicAdapter.ts)"
  },
  "WHATSAPP_MSG91_OTP_DISPATCH": {
    "envVars": [
      "WHATSAPP_ACCESS_TOKEN",
      "WHATSAPP_APP_SECRET",
      "WHATSAPP_PHONE_NUMBER_ID",
      "WHATSAPP_WABA_ID",
      "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
      "OTP_HMAC_SECRET"
    ],
    "honestFallback": "503 when WHATSAPP_SANDBOX_MODE=false and token unset; MSG91 SMS adapter not provisioned"
  },
  "DIGILOCKER_SETU_SUREPASS_KYC_KYB": {
    "envVars": [
      "NOT_PRESENT_IN_SERVER_ENV"
    ],
    "honestFallback": "Worker KYC / Agency GSTIN-PAN & penny-drop live API adapters not provisioned; masked manual review only"
  }
}
```

## 2. `INTEGRATION_PENDING` Destinations

```json
[
  {
    "index": 1,
    "destinationId": "buyer.home.today-shifts",
    "surface": "BUYER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/portals/buyer/banquets (server/waveKApi.ts)",
      "requiredWiredPath": "GET /api/v1/portals/buyer/today-shifts",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveKApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/PortalReadViewsPanel.tsx",
      "zodClientSchema": "src/domain/waveKClient.ts#buyerBanquetsResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.bookings, atithi_product_v1.worker_shift_assignments, atithi_product_v1.attendance_events",
      "migrationFile": "db/migrations/004_v14_29_product_v1.sql",
      "rlsRequired": "ENABLE + FORCE RLS with app.tenant_id + property scoping"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth (read-only GET); Origin verified on browser requests",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Keyset cursor pagination via server/v4PaginationCursorCodec.ts; property scope check via server/v4MultiPropertyContextGuard.ts"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Live PG16 query only; zero external credentials required"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "withTenantTx(app_runtime) returns only IST today's shifts matching caller tenant_id and property_id; cross-tenant returns 0 rows",
        "No raw worker PII fields leaked in response rows"
      ],
      "playwrightTestAssertions": [
        "BUYER navigates from rail to buyer.home.today-shifts and sees live hall counts without PendingDestinationBlueprint fallback",
        "Light mode only (0 dark:* classes) and zero console/5xx errors at 375px viewport"
      ]
    }
  },
  {
    "index": 2,
    "destinationId": "buyer.home.shift-feed",
    "surface": "BUYER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/day-one/notifications (server/waveQApi.ts)",
      "requiredWiredPath": "GET /api/v1/day-one/shift-feed",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveQApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/DayOneOpsPanel.tsx",
      "zodClientSchema": "src/domain/waveQClient.ts#notificationsResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.notification_outbox, atithi_product_v1.attendance_events, atithi_product_v1.audit_events",
      "migrationFile": "db/migrations/016_v14_68_wave_q_day_one.sql",
      "rlsRequired": "ENABLE + FORCE RLS with app.tenant_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Tenant-bound HMAC keyset cursor pagination"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Uses PG16 audit/attendance events; external push delivery optional"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Cross-tenant shift events excluded by FORCE RLS; WORKER/AGENCY calling buyer shift-feed gets 403 FORBIDDEN"
      ],
      "playwrightTestAssertions": [
        "BUYER renders chronological shift confirmation & gate timeline with EmptyState when 0 events exist"
      ]
    }
  },
  {
    "index": 3,
    "destinationId": "agency.dispatch.board",
    "surface": "AGENCY",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/portals/agency/bookings (waveKApi.ts); unmounted handler GET /api/v1/pending/agency/dispatch/board in server/v4PendingAgencyApi.ts",
      "requiredWiredPath": "GET /api/v1/pending/agency/dispatch/board",
      "httpMethod": "GET",
      "serverSourceFile": "server/v4PendingAgencyApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/PortalReadViewsPanel.tsx",
      "zodClientSchema": "src/domain/waveKClient.ts#agencyBookingsResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.bookings, atithi_product_v1.worker_shift_assignments",
      "migrationFile": "db/migrations/007_v14_53_wave_c.sql",
      "rlsRequired": "ENABLE + FORCE RLS with app.tenant_id + agency_user_id/agency_tenant_id filter"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Keyset cursor bound to destinationId + tenantId (server/v4PendingAgencyApi.ts:279-320)"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16 mount in server/index.ts needed; zero external credentials"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "AGENCY sees only own allocated/assigned bookings; BUYER/WORKER/SYSTEM receive 403 FORBIDDEN; cursor from Tenant A rejected with 400 on Tenant B"
      ],
      "playwrightTestAssertions": [
        "AGENCY opens Dispatch Board and sees live seat fill progress (allocatedCount / headcount) from mounted route"
      ]
    }
  },
  {
    "index": 4,
    "destinationId": "agency.dispatch.transport",
    "surface": "AGENCY",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "MISSING_DTO",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/pilot-ops/shift-alerts (pilotOpsApi.ts); unmounted GET /api/v1/pending/agency/dispatch/transport in server/v4PendingAgencyApi.ts",
      "requiredWiredPath": "GET /api/v1/pending/agency/dispatch/transport",
      "httpMethod": "GET",
      "serverSourceFile": "server/v4PendingAgencyApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/OpsViewsPanel.tsx",
      "zodClientSchema": "ADD_TO src/domain/waveLClient.ts#agencyDispatchTransportResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.shift_alerts, atithi_product_v1.worker_shift_assignments",
      "migrationFile": "db/migrations/005_v14_51_pilot_ops.sql",
      "rlsRequired": "ENABLE + FORCE RLS with app.tenant_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Keyset cursor bound to destinationId + tenantId"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Live GPS tracking is intentionally disabled (coarse reporting status & ETA only)"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Agency A cannot read Agency B shift alerts; Zod schema validates etaMinutes, shiftRef, status"
      ],
      "playwrightTestAssertions": [
        "AGENCY views Reporting Logistics table with ETA badges and zero raw worker phone/GPS coordinates"
      ]
    }
  },
  {
    "index": 5,
    "destinationId": "worker.schedule.offers",
    "surface": "WORKER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (UNVERIFIED, legacyTabId='standby-replacements')",
    "adapterGapTag": "MISSING_DTO",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/swap-requests, POST /api/v1/swap-requests/:id/respond (server/standbyReplacementApi.ts)",
      "requiredWiredPath": "GET /api/v1/swap-requests",
      "httpMethod": "GET",
      "serverSourceFile": "server/standbyReplacementApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/StandbyReplacementsPanel.tsx",
      "targetUiPanelFile": "src/components/StandbyReplacementsPanel.tsx",
      "zodClientSchema": "ADD_TO src/domain/productApiClient.ts#swapRequestListResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.worker_swap_requests, atithi_product_v1.shift_swaps",
      "migrationFile": "db/migrations/028_v4_08e3_standby_replacements.sql",
      "rlsRequired": "ENABLE + FORCE RLS scoped to tenant_id + worker_user_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin check on respond mutation",
      "mfaStepUp": "NONE",
      "makerChecker": "Replacement worker cannot be original requester (worker_swap_requests CHECK)",
      "idempotencyOrCas": "Idempotency-Key + row_version CAS on swap accept/decline"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "PG16 swap queue requires zero external secrets"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "WORKER B cannot accept shift offer targeted strictly at WORKER A unless standby pool open; stale row_version returns 409"
      ],
      "playwrightTestAssertions": [
        "WORKER views offers in ₹ with ₹0 fee notice, Zod parse succeeds on 200 payload at 375px"
      ]
    }
  },
  {
    "index": 6,
    "destinationId": "buyer.gate.supervisor-pad",
    "surface": "BUYER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "POST /api/v1/pilot-ops/shift-closes (ADMIN only for FINANCE_APPROVED, server/waveBApi.ts)",
      "requiredWiredPath": "POST /api/v1/bookings/:id/muster/supervisor-signoff",
      "httpMethod": "POST",
      "serverSourceFile": "server/waveBApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx (component src/components/SupervisorSignOffPad.tsx already built!)",
      "targetUiPanelFile": "src/components/SupervisorSignOffPad.tsx",
      "zodClientSchema": "src/domain/waveBClient.ts#financeShiftCloseRecordSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.finance_shift_closes, gm25_event_ledger_chain, gm25_supervised_offline_recoveries",
      "migrationFile": "db/migrations/033i_gm25_tables_and_rls.sql",
      "rlsRequired": "ENABLE + FORCE RLS + CHECK (worker_fee_paise = 0) + CHECK (lower(worker_user_id) <> lower(supervisor_user_id))"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin check mandatory",
      "mfaStepUp": "NONE for BUYER duty manager; ADMIN settlement close uses MFA",
      "makerChecker": "supervisor_user_id !== agency_submitter_id AND supervisor_user_id !== worker_user_id",
      "idempotencyOrCas": "Idempotency-Key + headcount conservation check (worked + noshow + swapped === scheduled)"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Append-only PG16 hash-chained ledger; zero external credentials required"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Same-user signoff rejected 403; headcount mismatch rejected 422; gm25_event_ledger_chain blocks UPDATE/DELETE via trigger"
      ],
      "playwrightTestAssertions": [
        "BUYER opens Supervisor Sign-Off Pad, signs off muster with offline recovery notice when outage >15m, receives server event hash"
      ]
    }
  },
  {
    "index": 7,
    "destinationId": "buyer.approvals.pending-reports",
    "surface": "BUYER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (UNVERIFIED, legacyTabId='unified-approvals')",
    "adapterGapTag": "MISSING_DTO",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/approvals/queue, POST /api/v1/approvals/:kind/:id/decide (server/unifiedApprovalsApi.ts)",
      "requiredWiredPath": "GET /api/v1/approvals/queue",
      "httpMethod": "GET",
      "serverSourceFile": "server/unifiedApprovalsApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/UnifiedApprovalsPanel.tsx",
      "targetUiPanelFile": "src/components/UnifiedApprovalsPanel.tsx",
      "zodClientSchema": "ADD_TO src/domain/productApiClient.ts#unifiedApprovalsQueueResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.unified_approval_decisions, atithi_product_v1.report_revisions",
      "migrationFile": "db/migrations/030_v4_08f1_unified_approvals.sql",
      "rlsRequired": "ENABLE + FORCE RLS scoped by tenant_id + property_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin check on /decide",
      "mfaStepUp": "Required for ADMIN high-risk overrides; BUYER decision checks property scope",
      "makerChecker": "Strict makerUserId !== checkerUserId -> 403 SELF_APPROVAL_FORBIDDEN",
      "idempotencyOrCas": "Optimistic version CAS + atomic decision insert"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16 workflow"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Creator of report revision gets 403 SELF_APPROVAL_FORBIDDEN when calling /decide; cross-tenant ID returns 404"
      ],
      "playwrightTestAssertions": [
        "BUYER views Shift Report Review queue parsed via new Zod DTO and approves/requests revision cleanly"
      ]
    }
  },
  {
    "index": 8,
    "destinationId": "agency.dispatch.reports",
    "surface": "AGENCY",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "POST /api/v1/bookings/:id/reports (productApi.ts); unmounted GET /api/v1/pending/agency/dispatch/reports (v4PendingAgencyApi.ts)",
      "requiredWiredPath": "GET /api/v1/pending/agency/dispatch/reports + POST /api/v1/bookings/:id/reports",
      "httpMethod": "POST",
      "serverSourceFile": "server/productApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/ProductShellView.tsx (dedicated shift report submit section)",
      "zodClientSchema": "src/domain/productApiClient.ts#reportMutationResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.report_revisions, atithi_product_v1.attendance_events",
      "migrationFile": "db/migrations/004_v14_29_product_v1.sql",
      "rlsRequired": "ENABLE + FORCE RLS with app.tenant_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin check",
      "mfaStepUp": "NONE",
      "makerChecker": "Submitting agency cannot approve own report revision",
      "idempotencyOrCas": "Server computes verifiedHeadcount strictly from attendance_events; rejects client headcount spoofing"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Server recomputes verifiedHeadcount from attendance_events even if forged count posted; revision_no monotonically increments"
      ],
      "playwrightTestAssertions": [
        "AGENCY submits shift report revision and sees server-verified headcount pill + PENDING buyer review badge"
      ]
    }
  },
  {
    "index": 9,
    "destinationId": "admin.approvals.inbox",
    "surface": "ADMIN",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (VERIFIED, evidenceRef='src/domain/domain.test.ts#T-WAVE-V407IJK-01')",
    "adapterGapTag": "MISSING_DTO",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/approvals/queue (server/unifiedApprovalsApi.ts)",
      "requiredWiredPath": "GET /api/v1/approvals/queue",
      "httpMethod": "GET",
      "serverSourceFile": "server/unifiedApprovalsApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/views/ProductShellView.tsx + src/components/UnifiedApprovalsPanel.tsx",
      "targetUiPanelFile": "src/components/UnifiedApprovalsPanel.tsx",
      "zodClientSchema": "ADD_TO src/domain/productApiClient.ts#unifiedApprovalsQueueResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.unified_approval_decisions, atithi_product_v1.policy_approvals",
      "migrationFile": "db/migrations/030_v4_08f1_unified_approvals.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin check on decision POST",
      "mfaStepUp": "X-MFA-Step-Up <= 300s required on UNIFIED_APPROVAL_DECIDE",
      "makerChecker": "maker_user_id <> checker_user_id",
      "idempotencyOrCas": "Optimistic version + atomic consumed_at IS NULL MFA grant"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Note: already WIRED in origin/main manifest, but missing typed Zod schema in src/domain/*Client.ts"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "ADMIN without MFA step-up receives 403 MFA_STEP_UP_REQUIRED; replayed step-up grant returns 403 STEP_UP_ALREADY_CONSUMED"
      ],
      "playwrightTestAssertions": [
        "ADMIN opens Approvals Inbox, completes TOTP step-up prompt, decides approval item created by another actor"
      ]
    }
  },
  {
    "index": 10,
    "destinationId": "buyer.compliance.muster-archive",
    "surface": "BUYER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/bookings/:id/attendance-summary (attendanceCoverageApi.ts)",
      "requiredWiredPath": "GET /api/v1/buyer/compliance/muster-archive",
      "httpMethod": "GET",
      "serverSourceFile": "server/attendanceCoverageApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/BuyerMusterPanel.tsx",
      "zodClientSchema": "src/domain/productApiClient.ts#bookingAttendanceSummaryResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.attendance_events, gm25_event_ledger_chain, atithi_product_v1.bookings",
      "migrationFile": "db/migrations/027_v4_08e2_attendance_coverage.sql",
      "rlsRequired": "ENABLE + FORCE RLS scoped by tenant_id + property_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE",
      "makerChecker": "Read-only archive derived from dual-signed shift closes",
      "idempotencyOrCas": "Keyset pagination + M3 k>=5 distinct-worker cohort privacy threshold on exports (server/v4WorkerReliabilityScorer.ts)"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Cross-tenant & cross-property muster records return 0 rows; CSV export applies formula neutralization"
      ],
      "playwrightTestAssertions": [
        "BUYER filters historical muster archive by property/city and downloads formula-safe CSV"
      ]
    }
  },
  {
    "index": 11,
    "destinationId": "buyer.home.quick-rebook",
    "surface": "BUYER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "POST /api/v1/core-ops/bookings (wavePApi.ts)",
      "requiredWiredPath": "POST /api/v1/bookings/:id/quick-rebook",
      "httpMethod": "POST",
      "serverSourceFile": "server/wavePApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx (contract src/domain/v4BuyerRebookContract.ts already built)",
      "targetUiPanelFile": "src/components/CoreOpsPanel.tsx",
      "zodClientSchema": "src/domain/wavePClient.ts#createBookingResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.bookings, atithi_product_v1.idempotency_keys",
      "migrationFile": "db/migrations/015_v14_67_wave_p_core_loop.sql",
      "rlsRequired": "ENABLE + FORCE RLS with tenant_id + property_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin check",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Mandatory Idempotency-Key + server-computed standby buffer >=10% ceil (server/v4BanquetEventRosterEngine.ts) + workerFeePaise === '0'"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16 booking creation"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Rebooking Tenant A source booking from Tenant B fails 404; duplicate Idempotency-Key returns same booking ID without double insert"
      ],
      "playwrightTestAssertions": [
        "BUYER clicks Quick Rebook, previews >=10% standby buffer + ₹ BigInt quote without auto-submit, confirms creation"
      ]
    }
  },
  {
    "index": 12,
    "destinationId": "buyer.bookings.quotes",
    "surface": "BUYER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/ops-views/buyer/event-quotes (waveLApi.ts) + POST /api/v1/quotes/:id/decide (standbyReplacementApi.ts)",
      "requiredWiredPath": "GET /api/v1/ops-views/buyer/event-quotes",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveLApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/OpsViewsPanel.tsx",
      "zodClientSchema": "src/domain/waveLClient.ts#eventQuotesResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.shift_quotes, atithi_product_v1.bookings",
      "migrationFile": "db/migrations/006_v14_52_wave_b.sql",
      "rlsRequired": "ENABLE + FORCE RLS scoped by tenant_id + property_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + CSRF on quote accept/reject",
      "mfaStepUp": "NONE",
      "makerChecker": "Agency submits quote (maker); Buyer decides quote (checker)",
      "idempotencyOrCas": "BigInt paise quote comparison with workerFeePaise = 0"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Agency submitting quote receives 403 if attempting to approve own quote; all quote amounts validated as integer paise"
      ],
      "playwrightTestAssertions": [
        "BUYER compares multi-agency quotes sorted cleanly with ₹ totals and ₹0 worker fee disclosure"
      ]
    }
  },
  {
    "index": 13,
    "destinationId": "buyer.gate.detail",
    "surface": "BUYER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (VERIFIED, evidenceRef='e2e/smoke.spec.ts#V4-08C.3a')",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/bookings/:id, POST /api/v1/bookings/:id/gate-tokens (server/productApi.ts)",
      "requiredWiredPath": "GET /api/v1/bookings/:id",
      "httpMethod": "GET",
      "serverSourceFile": "server/productApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/views/ProductShellView.tsx + src/components/OfflineQrTokenCard.tsx",
      "targetUiPanelFile": "src/views/ProductShellView.tsx",
      "zodClientSchema": "src/domain/productApiClient.ts#bookingDetailResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.bookings, atithi_product_v1.assignments, atithi_product_v1.qr_grants",
      "migrationFile": "db/migrations/004_v14_29_product_v1.sql",
      "rlsRequired": "ENABLE + FORCE RLS with app.tenant_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + CSRF + Origin on gate-token mint",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Single-use SHA-256 QR token grant bound to booking + assignment"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Uses runtime QR_SIGNING_SECRET; already wired"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Cross-tenant booking detail returns 404; minted qr_grants store SHA-256 digest only"
      ],
      "playwrightTestAssertions": [
        "BUYER mints single-use QR token for shift seat and sees 15m TTL countdown"
      ]
    }
  },
  {
    "index": 14,
    "destinationId": "buyer.gate.replacements",
    "surface": "BUYER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (UNVERIFIED, legacyTabId='standby-replacements')",
    "adapterGapTag": "MISSING_DTO",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/swap-requests, POST /api/v1/swap-requests/:id/respond (server/standbyReplacementApi.ts)",
      "requiredWiredPath": "GET /api/v1/swap-requests",
      "httpMethod": "GET",
      "serverSourceFile": "server/standbyReplacementApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/StandbyReplacementsPanel.tsx",
      "targetUiPanelFile": "src/components/StandbyReplacementsPanel.tsx",
      "zodClientSchema": "ADD_TO src/domain/productApiClient.ts#swapRequestListResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.worker_swap_requests, gm25_seat_swap_cas",
      "migrationFile": "db/migrations/028_v4_08e3_standby_replacements.sql + db/migrations/033i_gm25_tables_and_rls.sql",
      "rlsRequired": "ENABLE + FORCE RLS with app.tenant_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + CSRF + Origin",
      "mfaStepUp": "NONE",
      "makerChecker": "Agency/worker proposes swap; Buyer/Admin approves non-destructive substitution",
      "idempotencyOrCas": "Optimistic version CAS on gm25_seat_swap_cas -> 409 CONFLICT on concurrent swap"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Concurrent swap on same seat yields 1 success + 1 409 conflict; original seat marked SWAPPED_OUT non-destructively"
      ],
      "playwrightTestAssertions": [
        "BUYER views Replacement Log parsed via Zod schema and sees immutable out/in seat audit chain"
      ]
    }
  },
  {
    "index": 15,
    "destinationId": "buyer.agencies.scorecards",
    "surface": "BUYER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/portals/buyer/agency-reliability (server/waveKApi.ts)",
      "requiredWiredPath": "GET /api/v1/portals/buyer/agency-reliability",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveKApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/PortalReadViewsPanel.tsx",
      "zodClientSchema": "src/domain/waveKClient.ts#agencyReliabilityResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.bookings, atithi_product_v1.attendance_events, atithi_product_v1.shift_ratings",
      "migrationFile": "db/migrations/016_v14_68_wave_q_day_one.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "M3 k>=5 distinct-worker suppression applied via server/v4WorkerReliabilityScorer.ts & src/domain/gm25/gm25AgencyScorecard.ts"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16 cohort aggregation"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Cohorts with < 5 distinct workers return SUPPRESSED instead of individual-identifying percentages"
      ],
      "playwrightTestAssertions": [
        "BUYER renders Partner Scorecards showing bps reliability tiers and honest empty state when <5 distinct shifts"
      ]
    }
  },
  {
    "index": 16,
    "destinationId": "buyer.invoices.overview",
    "surface": "BUYER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (VERIFIED, evidenceRef='e2e/smoke.spec.ts#V4-08C.3a')",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/commercial/invoices (server/waveEApi.ts)",
      "requiredWiredPath": "GET /api/v1/commercial/invoices",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveEApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/CommercialOpsPanel.tsx",
      "targetUiPanelFile": "src/components/CommercialOpsPanel.tsx",
      "zodClientSchema": "src/domain/waveEClient.ts#gstInvoicePageSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.gst_invoices, atithi_product_v1.gst_adjustment_notes",
      "migrationFile": "db/migrations/009_v14_55_wave_e.sql",
      "rlsRequired": "ENABLE + FORCE RLS + append-only deny_row_mutation trigger"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE for BUYER read",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Keyset pagination; BigInt *_paise strings; CA sign-off watermark until caApproved=true"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Live PG16 works today; PDF bears DRAFT watermark until external CA sign-off"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Rule 46 invoice_number <=16 chars; UPDATE/DELETE on gst_invoices fails with SQLSTATE 23514"
      ],
      "playwrightTestAssertions": [
        "BUYER views Rule 46 GST invoices formatted via formatINR() with CGST/SGST/IGST split and ₹0 worker fee"
      ]
    }
  },
  {
    "index": 17,
    "destinationId": "agency.dispatch.detail",
    "surface": "AGENCY",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (VERIFIED, evidenceRef='src/navigation/manifest.test.ts#V4-08C.4a-01')",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "PUT /api/v1/bookings/:id/assignments (server/productApi.ts)",
      "requiredWiredPath": "PUT /api/v1/bookings/:id/assignments",
      "httpMethod": "PUT",
      "serverSourceFile": "server/productApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/views/ProductShellView.tsx",
      "targetUiPanelFile": "src/views/ProductShellView.tsx",
      "zodClientSchema": "src/domain/productApiClient.ts#assignmentsMutationResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.assignments, atithi_product_v1.worker_shift_assignments",
      "migrationFile": "db/migrations/004_v14_29_product_v1.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Non-destructive upsert with row_version CAS; BUYER/WORKER rejected 403"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Checked-in seat cannot be overwritten destructively; WORKER/BUYER receives 403"
      ],
      "playwrightTestAssertions": [
        "AGENCY assigns masked workers to shift seats and persists across reload"
      ]
    }
  },
  {
    "index": 18,
    "destinationId": "agency.dispatch.no-show",
    "surface": "AGENCY",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/ops-views/agency/attendance-alerts (waveLApi.ts) + POST /api/wave-x/team-leads/no-show-sweep (waveXApi.ts)",
      "requiredWiredPath": "GET /api/v1/ops-views/agency/attendance-alerts",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveLApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/OpsViewsPanel.tsx + src/components/StandbyReplacementsPanel.tsx",
      "zodClientSchema": "src/domain/waveLClient.ts#agencyAlertsResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.shift_alerts, atithi_product_v1.standby_claims, atithi_product_v1.worker_swap_requests",
      "migrationFile": "db/migrations/007_v14_53_wave_c.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token on standby replacement creation",
      "mfaStepUp": "NONE",
      "makerChecker": "Replacement confirmation requires secondary acceptor",
      "idempotencyOrCas": "Sorted lock order in server/standbyReplacementApi.ts avoids deadlocks"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "PG16 swap + alert queue works without external SMS/WhatsApp"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "No-show sweep excludes already checked-in workers; cross-agency alerts isolated via RLS"
      ],
      "playwrightTestAssertions": [
        "AGENCY inspects missed arrivals in Late & No-Show Desk and triggers non-destructive standby replacement"
      ]
    }
  },
  {
    "index": 19,
    "destinationId": "agency.crew.csv-import",
    "surface": "AGENCY",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (VERIFIED, evidenceRef='e2e/smoke.spec.ts#csv-onboarding-panel')",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "POST /api/v1/core-ops/roster-imports (server/wavePApi.ts:1198-1370)",
      "requiredWiredPath": "POST /api/v1/core-ops/roster-imports",
      "httpMethod": "POST",
      "serverSourceFile": "server/wavePApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/AgencyCsvImportPanel.tsx",
      "targetUiPanelFile": "src/components/AgencyCsvImportPanel.tsx",
      "zodClientSchema": "src/domain/wavePClient.ts#rosterBatchSingleResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.roster_import_batches",
      "migrationFile": "db/migrations/015_v14_67_wave_p_core_loop.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "<=500 rows, <=512KB payload (413), masked alias regex only, zero raw PII persisted, RFC4180 formula neutralization"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Batch >500 rows returns 400; raw Aadhaar/phone rejected into rejectedRows without DB storage; BUYER/WORKER -> 403"
      ],
      "playwrightTestAssertions": [
        "AGENCY uploads masked roster CSV, sees PartialSuccessPanel for invalid rows, formula injection neutralized on re-export"
      ]
    }
  },
  {
    "index": 20,
    "destinationId": "agency.vault.pf-esic",
    "surface": "AGENCY",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "EXTERNAL_503",
    "targetStatus": "BLOCKED_EXTERNAL_PENDING_PROVISION",
    "apiRoute": {
      "currentMounted": "GET /api/v1/readiness-views/agency/compliance-vault (waveMApi.ts); unmounted GET /api/v1/pending/agency/vault/pf-esic (v4PendingAgencyApi.ts)",
      "requiredWiredPath": "GET /api/v1/pending/agency/vault/pf-esic + POST /api/v1/agency/compliance/epfo-esic-verify",
      "httpMethod": "GET",
      "serverSourceFile": "server/gm25/gm25EpfoEsicAdapter.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/ReadinessViewsPanel.tsx + src/components/MarketplaceOpsPanel.tsx",
      "zodClientSchema": "src/domain/waveMClient.ts#complianceVaultResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.agency_compliance_docs, atithi_product_v1.agency_compliance_doc_reviews",
      "migrationFile": "db/migrations/025_v4_08s4_compliance_reviews.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token on upload/verify",
      "mfaStepUp": "ADMIN MFA step-up required when overriding/approving verification status",
      "makerChecker": "Agency submits TRRN/ESIC challan (maker); distinct ADMIN reviewer verifies (checker)",
      "idempotencyOrCas": "Strict masked UAN/ESIC validation + 503 circuit breaker when external provider missing"
    },
    "externalCredentialBlocker": {
      "blocked": true,
      "provider": "EPFO_ESIC_STATUTORY",
      "missingEnvVars": [
        "EPFO_ESIC_API_ENDPOINT",
        "EPFO_ESIC_API_TOKEN",
        "EPFO_ESIC_CLIENT_ID"
      ],
      "honestFallback": "NEVER fake WIRED for live challan verification: vault document list & expiry calculation work via PG16, while live EPFO TRRN/ESIC challan clearance MUST return 503 PROVIDER_UNCONFIGURED / PENDING_PROVIDER_CONFIRMATION"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Agency can store masked UAN/ESIC refs and read IST expiry buckets via PG16 FORCE RLS; live verification probe fails closed 503 without credentials"
      ],
      "playwrightTestAssertions": [
        "AGENCY views PF & ESIC Proof panel showing honest PENDING_PROVIDER_CONFIRMATION badge and zero raw UAN/Aadhaar digits"
      ]
    }
  },
  {
    "index": 21,
    "destinationId": "agency.settlements.summary",
    "surface": "AGENCY",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "EXTERNAL_503",
    "targetStatus": "BLOCKED_EXTERNAL_PENDING_PROVISION",
    "apiRoute": {
      "currentMounted": "GET /api/v1/final-views/agency/payout-ledger (waveNApi.ts); unmounted GET /api/v1/pending/agency/settlements/summary (v4PendingAgencyApi.ts)",
      "requiredWiredPath": "GET /api/v1/pending/agency/settlements/summary",
      "httpMethod": "GET",
      "serverSourceFile": "server/gm25/gm25AtomicSettlementService.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/FinalViewsPanel.tsx",
      "zodClientSchema": "src/domain/waveNClient.ts#agencyPayoutLedgerResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.gst_invoices, atithi_v14.payout_outbox, gm25_webhook_idempotency",
      "migrationFile": "db/migrations/033i_gm25_tables_and_rls.sql + db/migrations/020_v14_71_wave_t4_financial_integrity.sql",
      "rlsRequired": "ENABLE + FORCE RLS + CHECK (worker_fee_paise = 0)"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE for agency read; ADMIN settlement release requires X-MFA-Step-Up",
      "makerChecker": "NONE for read summary",
      "idempotencyOrCas": "BigInt paise sums only (zero Number()); strict workerFeePaise === '0'"
    },
    "externalCredentialBlocker": {
      "blocked": true,
      "provider": "RAZORPAYX_PAYOUT_BANKING",
      "missingEnvVars": [
        "RAZORPAYX_KEY_ID",
        "RAZORPAYX_KEY_SECRET",
        "RAZORPAYX_ACCOUNT_NUMBER",
        "RAZORPAY_WEBHOOK_SECRET"
      ],
      "honestFallback": "NEVER fake settled bank UTR status: invoice/accrual read-view runs on PG16, while live bank disbursement clearing MUST show PENDING_PROVIDER_CONFIRMATION / 503"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Any row with worker_fee_paise > 0 throws WORKER_FEE_INVARIANT_VIOLATION / 23514 check violation; cross-tenant ledger rows return 0"
      ],
      "playwrightTestAssertions": [
        "AGENCY sees ₹ INR BigInt totals, ₹0 worker fee line, and honest PENDING_PROVIDER_CONFIRMATION pill until RazorpayX provisioned"
      ]
    }
  },
  {
    "index": 22,
    "destinationId": "worker.shift.current",
    "surface": "WORKER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (VERIFIED, evidenceRef='e2e/smoke.spec.ts#V4-08C.5')",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/portals/worker/shifts (waveKApi.ts) + GET /api/v1/bookings (productApi.ts)",
      "requiredWiredPath": "GET /api/v1/portals/worker/shifts",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveKApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/WorkerMyShiftPanel.tsx",
      "targetUiPanelFile": "src/components/WorkerMyShiftPanel.tsx",
      "zodClientSchema": "src/domain/waveKClient.ts#workerShiftsResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.assignments, atithi_product_v1.worker_shift_assignments",
      "migrationFile": "db/migrations/007_v14_53_wave_c.sql",
      "rlsRequired": "ENABLE + FORCE RLS scoped by tenant_id + worker_user_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Strict caller sub filtering (worker sees only own assigned shifts)"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "WORKER B cannot enumerate WORKER A assignments"
      ],
      "playwrightTestAssertions": [
        "375px WORKER shell renders My Shift hero, thumb-zone Running Late/SOS buttons >=44px, and offline sync indicator"
      ]
    }
  },
  {
    "index": 23,
    "destinationId": "worker.scan.gate",
    "surface": "WORKER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (VERIFIED, evidenceRef='src/navigation/manifest.test.ts#V4-08C.1-05')",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "POST /api/v1/assignments/:id/clock (server/productApi.ts)",
      "requiredWiredPath": "POST /api/v1/assignments/:id/clock",
      "httpMethod": "POST",
      "serverSourceFile": "server/productApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/QrCameraScannerPanel.tsx",
      "targetUiPanelFile": "src/components/QrCameraScannerPanel.tsx",
      "zodClientSchema": "src/domain/productApiClient.ts#clockResponseSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.qr_grants, atithi_product_v1.attendance_events, gm25_supervised_offline_recoveries",
      "migrationFile": "db/migrations/004_v14_29_product_v1.sql + db/migrations/033i_gm25_tables_and_rls.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin",
      "mfaStepUp": "NONE",
      "makerChecker": "Outage >15m expired QR requires distinct supervisor recovery",
      "idempotencyOrCas": "Single-use QR digest + idempotency key; 409 on replay"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16 + browser BarcodeDetector / manual token entry fallback"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Second clock with same QR jti fails 409 REPLAY_DETECTED; expired token fails 401"
      ],
      "playwrightTestAssertions": [
        "WORKER scans/submits single-use QR offline -> queues -> syncs online cleanly once without duplicate check-in"
      ]
    }
  },
  {
    "index": 24,
    "destinationId": "worker.earnings.overview",
    "surface": "WORKER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (VERIFIED, evidenceRef='src/navigation/manifest.test.ts#V4-08C.1-04')",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/portals/worker/earnings-summary (server/waveKApi.ts)",
      "requiredWiredPath": "GET /api/v1/portals/worker/earnings-summary",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveKApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/views/ProductShellView.tsx + src/components/FinalSixOpsPanel.tsx",
      "targetUiPanelFile": "src/components/PortalReadViewsPanel.tsx + src/components/FinalSixOpsPanel.tsx",
      "zodClientSchema": "src/domain/waveKClient.ts#workerEarningsSummarySchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.worker_payout_trackers, atithi_product_v1.attendance_events",
      "migrationFile": "db/migrations/018_v14_70_wave_s_final_six.sql",
      "rlsRequired": "ENABLE + FORCE RLS scoped by tenant_id + worker_user_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE (read-only earnings mirror)",
      "idempotencyOrCas": "Mandatory workerFeePaise === '0', zero wallet language, direct bank DBT only"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Earnings summary & verified shift accruals work from PG16; bank UTR confirmation status surfaces honest PENDING_PROVIDER_CONFIRMATION without RazorpayX"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "All rows assert worker_fee_paise = 0; WORKER A sees 0 rows of WORKER B"
      ],
      "playwrightTestAssertions": [
        "WORKER sees ₹0 worker fee banner, zero 'wallet' text, and tabular ₹ earnings at 375px"
      ]
    }
  },
  {
    "index": 25,
    "destinationId": "worker.appeals.submit",
    "surface": "WORKER",
    "group": "GM25_OPERATIONAL",
    "originMainManifestStatus": "WIRED (UNVERIFIED, legacyTabId='worker-appeals')",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "POST /api/v1/disputes/appeals (server/waveIApi.ts)",
      "requiredWiredPath": "POST /api/v1/disputes/appeals",
      "httpMethod": "POST",
      "serverSourceFile": "server/waveIApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/SafetySosIncidentsPanel.tsx",
      "targetUiPanelFile": "src/components/SafetySosIncidentsPanel.tsx",
      "zodClientSchema": "src/domain/waveIClient.ts#workerAppealSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.worker_appeals, atithi_product_v1.dispute_events",
      "migrationFile": "db/migrations/013_v14_60_wave_i_disputes.sql",
      "rlsRequired": "ENABLE + FORCE RLS scoped by tenant_id + worker_user_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin",
      "mfaStepUp": "ADMIN MFA step-up required when deciding appeal",
      "makerChecker": "Worker/Agency submits appeal (maker); distinct ADMIN/BUYER decides (checker)",
      "idempotencyOrCas": "Raw PII rejected from appeal notes via v4DisputeEvidencePackVerifier/scrubber; workerAppealFeePaise === '0'"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Pure PG16"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Appeal containing raw Aadhaar/PAN/OTP/phone rejected fail-closed; appealer cannot decide own appeal (403)"
      ],
      "playwrightTestAssertions": [
        "WORKER raises zero-fee fairness appeal with evidence hash note and verifies it appears in Active Appeals"
      ]
    }
  },
  {
    "index": 26,
    "destinationId": "public.overview.home",
    "surface": "PUBLIC",
    "group": "PUBLIC_PORTAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/wave-r/health-gate (waveRApi.ts) — no anonymous /api/v1/public/catalog mounted in index.ts yet",
      "requiredWiredPath": "GET /api/v1/public/catalog/home",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveRApi.ts (extend with public catalog handler)"
    },
    "uiPanel": {
      "currentUiFile": "src/views/LandingPage.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicCatalogEntrySchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "NONE (read-only sanitized public metadata; zero tenant table queries)",
      "migrationFile": "NONE",
      "rlsRequired": "N/A (no tenant data touched; Cache-Control: public, max-age=300; X-Content-Type-Options: nosniff)"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC (unauthenticated read-only; if session-aware allowlist: ADMIN, BUYER, AGENCY, WORKER — ZERO SYSTEM)"
      ],
      "csrfAndOrigin": "GET only (POST/PUT/DELETE fail-closed 405 Allow: GET)",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Strict slug allowlist rejecting __proto__/constructor/../etc/passwd -> 404 (e2e/v4PendingPublicCatalog.spec.ts)"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Public catalog metadata needs zero external credentials"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Public route executes zero tenant-scoped SQL and leaks zero internal DB/secret strings"
      ],
      "playwrightTestAssertions": [
        "e2e/v4PendingPublicCatalog.spec.ts: GET /api/v1/public/catalog/home returns 200, X-Content-Type-Options: nosniff, Pan-India copy, ₹0 pledge, 405 on POST"
      ]
    }
  },
  {
    "index": 27,
    "destinationId": "public.overview.how-it-works",
    "surface": "PUBLIC",
    "group": "PUBLIC_PORTAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "MISSING_DTO",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/wave-r/offline-queue-status (waveRApi.ts)",
      "requiredWiredPath": "GET /api/v1/public/catalog/how-it-works",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveRApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx (How It Works workflow view)",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicCatalogEntrySchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "NONE (read-only workflow & offline policy spec)",
      "migrationFile": "NONE",
      "rlsRequired": "N/A"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC (unauthenticated GET only; ZERO SYSTEM)"
      ],
      "csrfAndOrigin": "GET only (405 on unsafe methods)",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "X-Content-Type-Options: nosniff + zero PII/secrets"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Static/catalog response"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None (stateless public metadata endpoint; verify zero DB queries on public GET)"
      ],
      "playwrightTestAssertions": [
        "Public How-It-Works view renders single-use QR + GST close workflow in en/te/hi/ta/kn with Light Mode only"
      ]
    }
  },
  {
    "index": 28,
    "destinationId": "public.overview.cities",
    "surface": "PUBLIC",
    "group": "PUBLIC_PORTAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/wave-s/marketplace/bidding-discovery (authenticated waveSApi.ts)",
      "requiredWiredPath": "GET /api/v1/public/catalog/cities",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveSApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx (city data in src/data/cityLaunchConfig.ts)",
      "targetUiPanelFile": "src/components/CityReadinessPanel.tsx (public sanitized subset) or LandingPage.tsx",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicCitiesCatalogSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "atithi_product_v1.city_launch_configs (non-tenant sanitized projection only)",
      "migrationFile": "db/migrations/010_v14_56_wave_f.sql",
      "rlsRequired": "Expose strictly aggregate public city wave flags; zero tenant_id or customer names"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC (unauthenticated GET only; ZERO SYSTEM)"
      ],
      "csrfAndOrigin": "GET only (405 on unsafe methods)",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Strip internal pilot/tenant counts; Pan-India multi-city list (HYD/BLR/BOM/DEL/MAA/CCU/VTZ)"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Uses static cityLaunchConfig.ts + sanitized launch flags"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Aggregate city projection never returns tenant_id, user_id, or property names"
      ],
      "playwrightTestAssertions": [
        "e2e/v4PendingPublicCatalog.spec.ts & e2e/v4PanIndiaComplianceAndZeroFee.spec.ts assert Pan-India coverage & zero legacy Vizag-only lock"
      ]
    }
  },
  {
    "index": 29,
    "destinationId": "public.overview.zero-fee",
    "surface": "PUBLIC",
    "group": "PUBLIC_PORTAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "MISSING_DTO",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/portals/worker/earnings-summary (authenticated waveKApi.ts)",
      "requiredWiredPath": "GET /api/v1/public/catalog/zero-fee",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveKApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx (ZeroFeeTrustShield charter section)",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicCatalogEntrySchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "NONE (constitutional constant workerFeePaise='0')",
      "migrationFile": "NONE",
      "rlsRequired": "N/A"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC (unauthenticated GET only; ZERO SYSTEM)"
      ],
      "csrfAndOrigin": "GET only (405 on unsafe methods)",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Asserts workerFeePaise === '0', no wallet, direct bank DBT"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Zero external credentials required"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None (verified at schema layer via CHECK worker_fee_paise = 0 across all payout tables)"
      ],
      "playwrightTestAssertions": [
        "e2e/v4PendingPublicCatalog.spec.ts: GET /api/v1/public/catalog/zero-fee returns ₹0 pledge + '0' workerFeePaise + X-Content-Type-Options: nosniff"
      ]
    }
  },
  {
    "index": 30,
    "destinationId": "public.hotels.overview",
    "surface": "PUBLIC",
    "group": "PUBLIC_PORTAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/onboarding/profile (authenticated BUYER/ADMIN in waveOApi.ts)",
      "requiredWiredPath": "GET /api/v1/public/catalog/hotels-overview",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveOApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx (Hotels solution detail card)",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicCatalogEntrySchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "NONE (anonymous B2B capability catalog)",
      "migrationFile": "NONE",
      "rlsRequired": "N/A"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC (unauthenticated GET only; ZERO SYSTEM)"
      ],
      "csrfAndOrigin": "GET only (405 on unsafe methods)",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Zero private buyer tenant profile data exposed"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Zero external credentials"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Ensure /api/v1/onboarding/profile still requires BUYER/ADMIN auth (401 anonymous) while public catalog slug stays sanitized"
      ],
      "playwrightTestAssertions": [
        "e2e/v4PendingPublicCatalog.spec.ts: GET /api/v1/public/catalog/hotels-overview returns 200 with zero PII/secrets"
      ]
    }
  },
  {
    "index": 31,
    "destinationId": "public.agencies.overview",
    "surface": "PUBLIC",
    "group": "PUBLIC_PORTAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/readiness-views/agency/compliance-vault (authenticated AGENCY/ADMIN in waveMApi.ts)",
      "requiredWiredPath": "GET /api/v1/public/catalog/agencies-overview",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveMApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx (Agencies solution detail card)",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicCatalogEntrySchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "NONE (anonymous agency capability & compliance SLA overview)",
      "migrationFile": "NONE",
      "rlsRequired": "N/A"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC (unauthenticated GET only; ZERO SYSTEM)"
      ],
      "csrfAndOrigin": "GET only (405 on unsafe methods)",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Zero private agency compliance vault docs leaked"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Zero external credentials"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Verify authenticated compliance-vault stays 401 anonymous while catalog/agencies-overview serves public SLA summary"
      ],
      "playwrightTestAssertions": [
        "e2e/v4PendingPublicCatalog.spec.ts: GET /api/v1/public/catalog/agencies-overview passes headers & zero-PII contract"
      ]
    }
  },
  {
    "index": 32,
    "destinationId": "public.workers.overview",
    "surface": "PUBLIC",
    "group": "PUBLIC_PORTAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/wave-s/worker/payout-tracker (authenticated WORKER/ADMIN in waveSApi.ts)",
      "requiredWiredPath": "GET /api/v1/public/catalog/workers-overview",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveSApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx (Workers solution detail card)",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicCatalogEntrySchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE",
      "rlsRequired": "N/A"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC (unauthenticated GET only; ZERO SYSTEM)"
      ],
      "csrfAndOrigin": "GET only (405 on unsafe methods)",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Must state ₹0 worker fee, direct bank DBT, no worker wallet"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Zero external credentials"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Verify authenticated payout-tracker fails closed 401 for anonymous callers"
      ],
      "playwrightTestAssertions": [
        "Workers overview public page renders in en/te/hi/ta/kn with ₹0 fee charter and CTA to /worker sign-in"
      ]
    }
  },
  {
    "index": 33,
    "destinationId": "public.security.dpdp",
    "surface": "PUBLIC",
    "group": "PUBLIC_PORTAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "PATH_MISMATCH",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/pilot-ops/dpdp-consents (authenticated pilotOpsApi.ts)",
      "requiredWiredPath": "GET /api/v1/public/catalog/security-dpdp",
      "httpMethod": "GET",
      "serverSourceFile": "server/pilotOpsApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx (DPDP Privacy Notice view)",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicCatalogEntrySchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "NONE (statutory privacy notice metadata; policy version constant dpdp-2026.1)",
      "migrationFile": "NONE",
      "rlsRequired": "N/A"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC (unauthenticated GET only; ZERO SYSTEM)"
      ],
      "csrfAndOrigin": "GET only (405 on unsafe methods)",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Zero customer consent records exposed"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Zero external credentials"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Verify /api/v1/pilot-ops/dpdp-consents still rejects unauthenticated callers 401"
      ],
      "playwrightTestAssertions": [
        "Public DPDP notice renders policyVersion dpdp-2026.1, retention timelines, and grievance escalation link"
      ]
    }
  },
  {
    "index": 34,
    "destinationId": "public.pricing.overview",
    "surface": "PUBLIC",
    "group": "PUBLIC_PORTAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "MISSING_DTO",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/final-views/admin/commercial-solver (ADMIN-only waveNApi.ts)",
      "requiredWiredPath": "GET /api/v1/public/catalog/pricing-overview",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveNApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx (B2B Fee Transparency schedule)",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicPricingCatalogSchema",
      "l10nKeysFile": "src/domain/gm25/gm25L10nKeys.ts"
    },
    "database": {
      "schemaTable": "NONE (published B2B pricing tiers in Paise decimal strings, workerFeePaise='0')",
      "migrationFile": "NONE",
      "rlsRequired": "N/A"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC (unauthenticated GET only; ZERO SYSTEM)"
      ],
      "csrfAndOrigin": "GET only (405 on unsafe methods)",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Must never expose ADMIN commercial-solver tenant aggregates"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": null,
      "honestFallback": "Zero external credentials"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Verify /api/v1/final-views/admin/commercial-solver stays strict ADMIN-only (401/403 for anonymous/non-ADMIN)"
      ],
      "playwrightTestAssertions": [
        "e2e/v4PendingPublicCatalog.spec.ts: GET /api/v1/public/catalog/pricing-overview returns 200, ₹0 worker fee, valid JSON, zero PII"
      ]
    }
  },
  {
    "index": 35,
    "destinationId": "public.access.sign-in",
    "surface": "PUBLIC",
    "group": "PUBLIC_PORTAL",
    "originMainManifestStatus": "NOT_AVAILABLE",
    "adapterGapTag": "MOUNTED_MATCHED",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "POST /api/v1/auth/login (server/productApi.ts)",
      "requiredWiredPath": "POST /api/v1/auth/login (+ optional POST /api/wave-r/auth/otp-request)",
      "httpMethod": "POST",
      "serverSourceFile": "server/productApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/views/ProductShellView.tsx (/login standalone route)",
      "targetUiPanelFile": "src/views/ProductShellView.tsx + src/components/ShellAuthOpsPanel.tsx",
      "zodClientSchema": "src/domain/productApiClient.ts#loginResponseSchema",
      "l10nKeysFile": "src/i18n/index.tsx"
    },
    "database": {
      "schemaTable": "atithi_product_v1.users, atithi_product_v1.cookie_sessions, atithi_product_v1.auth_otp_challenges",
      "migrationFile": "db/migrations/023_v14_83_wave_v4_08a1_cookie_sessions.sql",
      "rlsRequired": "ENABLE + FORCE RLS on auth tables; SHA-256 session token digest only"
    },
    "securityGuards": {
      "rbacRoles": [
        "ADMIN",
        "BUYER",
        "AGENCY",
        "WORKER (role-scoped sign-in paths; no /dev or /admin buttons on LandingPage)"
      ],
      "csrfAndOrigin": "Origin check + issues __Host-ao_session + HMAC CSRF token",
      "mfaStepUp": "ADMIN MFA challenge supported on login",
      "makerChecker": "NONE",
      "idempotencyOrCas": "Rate-limited via server/v4SlidingWindowRateLimiter.ts; zero password_hash in response"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": "WHATSAPP_MSG91_OTP_DISPATCH (OTP mode only)",
      "honestFallback": "Email/password cookie login works locally on PG16; production phone SMS/WhatsApp OTP delivery flagged BLOCKED unless MSG91/WHATSAPP_ACCESS_TOKEN configured"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "cookie_sessions persists only SHA-256 digest; login sets __Host-ao_session; logout revokes digest immediately (401 on replay)"
      ],
      "playwrightTestAssertions": [
        "Role-specific /buyer, /agency, /worker, /login routes sign in via cookie auth; LandingPage leaks zero /dev or /admin links"
      ]
    }
  }
]
```

## 3. `STATIC_LOCAL` Destinations

```json
[
  {
    "index": 1,
    "destinationId": "public.overview.roles",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy in pendingPublicCopy.ts)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (or GET /api/v1/public/catalog/roles)",
      "httpMethod": "GET",
      "serverSourceFile": "src/data/cityLaunchConfig.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE (static typed L10n)"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff, Light Mode only"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None (zero DB dependency)"
      ],
      "playwrightTestAssertions": [
        "Renders banquet/steward/chef/housekeeping catalog in 5 locales at 375px with 0 dark:* classes"
      ]
    }
  },
  {
    "index": 2,
    "destinationId": "public.hotels.qr-gate",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static feature page)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Explains single-use 15m basement-resilient QR gate tokens without revealing secrets"
      ]
    }
  },
  {
    "index": 3,
    "destinationId": "public.hotels.reconciliation",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static feature page)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Explains server-verified muster close before invoice generation with zero hardcoded fake invoice metrics"
      ]
    }
  },
  {
    "index": 4,
    "destinationId": "public.hotels.chains",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static feature page)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Describes multi-property tenant isolation honestly without naming private customer hotels"
      ]
    }
  },
  {
    "index": 5,
    "destinationId": "public.agencies.csv",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static feature page)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Explains masked roster CSV schema & formula-safe export without raw PII samples"
      ]
    }
  },
  {
    "index": 6,
    "destinationId": "public.agencies.replacements",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static feature page)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Explains non-destructive standby replacement seat audit workflow cleanly"
      ]
    }
  },
  {
    "index": 7,
    "destinationId": "public.agencies.settlements",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static feature page)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "States ₹0 worker fee, clear GST reconciliation, and direct bank settlement disclosure"
      ]
    }
  },
  {
    "index": 8,
    "destinationId": "public.workers.safety",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static Safe Work Charter)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Renders Safe Work Charter + 112 emergency guidance at 375px with zero dark:* classes"
      ]
    }
  },
  {
    "index": 9,
    "destinationId": "public.workers.appeals",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static Fairness Appeals guide)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Displays zero-fee appeal guarantee and neutral review SLA"
      ]
    }
  },
  {
    "index": 10,
    "destinationId": "public.workers.privacy",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static Privacy Promise)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "States DPDP masked-ID policy & zero public Aadhaar/PAN exposure"
      ]
    }
  },
  {
    "index": 11,
    "destinationId": "public.workers.guides",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static Mobile Shift Guide)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Renders step-by-step basement QR check-in walkthrough readable at 375px in en/te/hi/ta/kn"
      ]
    }
  },
  {
    "index": 12,
    "destinationId": "public.security.architecture",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (covered in e2e/v4PendingPublicCatalog.spec.ts)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "GET /api/v1/public/catalog/security-architecture",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveRApi.ts (static catalog handler)"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicCatalogEntrySchema"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "GET only (405 POST/PUT/DELETE)",
      "securityHeaders": "nosniff, Cache-Control"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "e2e/v4PendingPublicCatalog.spec.ts: GET /api/v1/public/catalog/security-architecture returns 200, covers RLS/HttpOnly/CSRF, zero secrets"
      ]
    }
  },
  {
    "index": 13,
    "destinationId": "public.security.audit",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (covered in e2e/v4PendingPublicCatalog.spec.ts)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "GET /api/v1/public/catalog/security-audit",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveRApi.ts (static catalog handler)"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicCatalogEntrySchema"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "GET only (405 POST/PUT/DELETE)",
      "securityHeaders": "nosniff, Cache-Control"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "e2e/v4PendingPublicCatalog.spec.ts: GET /api/v1/public/catalog/security-audit returns 200 with append-only auditability copy, zero secrets"
      ]
    }
  },
  {
    "index": 14,
    "destinationId": "public.security.disclosures",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static security.txt / disclosure policy)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Displays coordinated vulnerability disclosure policy without exposing internal keys"
      ]
    }
  },
  {
    "index": 15,
    "destinationId": "public.security.terms",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static Terms of Service)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Terms of Service page accessible via keyboard navigation with WCAG 2.1 AA contrast"
      ]
    }
  },
  {
    "index": 16,
    "destinationId": "public.pricing.gst",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static GST breakdown guide)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Displays 18% GST SAC 998519 / Rule 46 clarity with ₹ amounts and ₹0 worker fee"
      ]
    }
  },
  {
    "index": 17,
    "destinationId": "public.pricing.enterprise",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static Enterprise SLA schedule)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Enterprise Volumes card links cleanly to Walkthrough intake without fake pricing"
      ]
    }
  },
  {
    "index": 18,
    "destinationId": "public.pricing.faq",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (static/local copy)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static Billing FAQ)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Read-only static",
      "securityHeaders": "nosniff"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Billing FAQ accordion expands cleanly via Enter/Space keyboard focus"
      ]
    }
  },
  {
    "index": 19,
    "destinationId": "worker.scan.tips",
    "surface": "WORKER",
    "originMainStatus": "NOT_AVAILABLE (static/local worker guide)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (client-local low-light scanner guide)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/QrCameraScannerPanel.tsx (collapsible guide)",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Authenticated shell only",
      "securityHeaders": "Light Mode only"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None (static local aid)"
      ],
      "playwrightTestAssertions": [
        "Renders dim banquet basement QR tips at 375px in en/te/hi with >=44px dismiss control"
      ]
    }
  },
  {
    "index": 20,
    "destinationId": "worker.trust.conduct",
    "surface": "WORKER",
    "originMainStatus": "NOT_AVAILABLE (static/local worker charter)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (client-local Rights & Conduct charter)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/WorkerTrustPanel.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Authenticated shell only",
      "securityHeaders": "Light Mode only"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Displays ₹0 fee right, direct DBT, and PoSH escalation links cleanly on 375px mobile"
      ]
    }
  },
  {
    "index": 21,
    "destinationId": "worker.appeals.sla",
    "surface": "WORKER",
    "originMainStatus": "NOT_AVAILABLE (static/local guide)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static SLA milestone guide referencing server/v4SlaEscalationStateMachine.ts)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/SafetySosIncidentsPanel.tsx (Appeals SLA card)",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Authenticated shell only",
      "securityHeaders": "Light Mode only"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Shows clear intake-to-resolution SLA windows in regional Indian languages"
      ]
    }
  },
  {
    "index": 22,
    "destinationId": "worker.appeals.rights",
    "surface": "WORKER",
    "originMainStatus": "NOT_AVAILABLE (static/local guide)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static Fairness Policy charter)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/SafetySosIncidentsPanel.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Authenticated shell only",
      "securityHeaders": "Light Mode only"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Plain-language worker fairness charter passes axe-core AA checks"
      ]
    }
  },
  {
    "index": 23,
    "destinationId": "worker.safety.guidelines",
    "surface": "WORKER",
    "originMainStatus": "NOT_AVAILABLE (static/local guide)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static Venue Safety Rules)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/SafetySosIncidentsPanel.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Authenticated shell only",
      "securityHeaders": "Light Mode only"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Kitchen/floor/late-night transit tips render offline without network requests"
      ]
    }
  },
  {
    "index": 24,
    "destinationId": "worker.safety.respect",
    "surface": "WORKER",
    "originMainStatus": "NOT_AVAILABLE (static/local charter)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static Dignity & PoSH Charter)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/SafetySosIncidentsPanel.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Authenticated shell only",
      "securityHeaders": "Light Mode only"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Zero-tolerance harassment policy & SOS deep-link work at 375px"
      ]
    }
  },
  {
    "index": 25,
    "destinationId": "worker.safety.training",
    "surface": "WORKER",
    "originMainStatus": "NOT_AVAILABLE (static/local refresher)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static Quick Refresher cards)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/WorkerTrustPanel.tsx",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Authenticated shell only",
      "securityHeaders": "Light Mode only"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "Refresher guide readable offline with zero horizontal scroll at 375px"
      ]
    }
  },
  {
    "index": 26,
    "destinationId": "worker.account.help",
    "surface": "WORKER",
    "originMainStatus": "NOT_AVAILABLE (static/local FAQ)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "requiredWiredPath": "NONE (static FAQ & Help)",
      "httpMethod": "GET",
      "serverSourceFile": "N/A"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/ProductShellView.tsx (Trust & Help tab)",
      "zodClientSchema": "NONE"
    },
    "database": {
      "schemaTable": "NONE",
      "migrationFile": "NONE"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Authenticated shell only",
      "securityHeaders": "Light Mode only"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "None"
      ],
      "playwrightTestAssertions": [
        "FAQ accordion answers QR, ₹0 fee, and DBT questions cleanly offline"
      ]
    }
  }
]
```

## 4. Highest-ROI `NOT_AVAILABLE` Destinations

```json
[
  {
    "destinationId": "admin.compliance.vendor-docs",
    "surface": "ADMIN",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "UNMOUNTED in server/index.ts — already implemented in server/v4PendingAgencyApi.ts as GET /api/v1/pending/admin/compliance/vendor-docs (+ add POST decide)",
      "httpMethod": "GET / POST",
      "serverSourceFile": "server/v4PendingAgencyApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/MarketplaceOpsPanel.tsx",
      "zodClientSchema": "src/domain/waveMClient.ts#complianceVaultResponseSchema"
    },
    "database": {
      "schemaTable": "atithi_product_v1.agency_compliance_docs, atithi_product_v1.agency_compliance_doc_reviews",
      "migrationFile": "db/migrations/025_v4_08s4_compliance_reviews.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin on decide",
      "mfaStepUp": "X-MFA-Step-Up <= 300s",
      "makerChecker": "reviewer_user_id <> agency_user_id (CHECK + handler)"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "honestFallback": "Vault document review works on PG16; automated EPFO/ESIC lookup blocked until EPFO_ESIC_API_* provisioned"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "BUYER/AGENCY/WORKER/SYSTEM get 403; self-review gets 403 SELF_APPROVAL_FORBIDDEN"
      ],
      "playwrightTestAssertions": [
        "ADMIN filters expiring agency PSARA/FSSAI docs and completes MFA review"
      ]
    }
  },
  {
    "destinationId": "agency.vault.licences",
    "surface": "AGENCY",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "UNMOUNTED — implemented in server/v4PendingAgencyApi.ts (GET /api/v1/pending/agency/vault/licences)",
      "httpMethod": "GET",
      "serverSourceFile": "server/v4PendingAgencyApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/ReadinessViewsPanel.tsx",
      "zodClientSchema": "src/domain/waveMClient.ts#complianceVaultResponseSchema"
    },
    "database": {
      "schemaTable": "atithi_product_v1.agency_compliance_docs, atithi_product_v1.agency_compliance_doc_reviews",
      "migrationFile": "db/migrations/025_v4_08s4_compliance_reviews.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE for read; ADMIN review for verify"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "honestFallback": "IST expiry buckets calculated by server/v4AgencyComplianceExpiryEngine.ts & v4PendingAgencyApi.ts; external govt API optional"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Scoped strictly to agency_user_id when role=AGENCY; keyset cursor bound to destinationId+tenantId"
      ],
      "playwrightTestAssertions": [
        "AGENCY sees LABOUR_LICENSE/FSSAI/POLICE_VERIFICATION expiry status pills in en/te/hi"
      ]
    }
  },
  {
    "destinationId": "agency.vault.insurance",
    "surface": "AGENCY",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "UNMOUNTED — implemented in server/v4PendingAgencyApi.ts (GET /api/v1/pending/agency/vault/insurance)",
      "httpMethod": "GET",
      "serverSourceFile": "server/v4PendingAgencyApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/ReadinessViewsPanel.tsx",
      "zodClientSchema": "src/domain/waveMClient.ts#complianceVaultResponseSchema"
    },
    "database": {
      "schemaTable": "atithi_product_v1.agency_compliance_docs",
      "migrationFile": "db/migrations/007_v14_53_wave_c.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "honestFallback": "Pure PG16"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Returns only doc_type='INSURANCE' for caller tenant; 403 for BUYER/WORKER"
      ],
      "playwrightTestAssertions": [
        "AGENCY checks WC/GL insurance expiry banner and masked ref"
      ]
    }
  },
  {
    "destinationId": "admin.approvals.payout-releases",
    "surface": "ADMIN",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "BLOCKED_EXTERNAL_PENDING_PROVISION",
    "apiRoute": {
      "currentMounted": "MISSING (needs GET/POST /api/v1/admin/payout-batches/:batchId/release bridging server/payoutWorker.ts & waveNApi.ts)",
      "httpMethod": "POST",
      "serverSourceFile": "server/payoutWorker.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/UnifiedApprovalsPanel.tsx",
      "zodClientSchema": "ADD_TO src/domain/waveNClient.ts#payoutReleaseResponseSchema"
    },
    "database": {
      "schemaTable": "atithi_v14.payout_outbox, NEW payout_hold_releases",
      "migrationFile": "NEW migration extending db/migrations/020_v14_71_wave_t4_financial_integrity.sql",
      "rlsRequired": "ENABLE + FORCE RLS + CHECK (worker_fee_paise = 0) + CHECK (checker_user_id <> maker_user_id)"
    },
    "securityGuards": {
      "rbacRoles": [
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin",
      "mfaStepUp": "Mandatory X-MFA-Step-Up <= 300s",
      "makerChecker": "Strict maker_user_id <> checker_user_id",
      "idempotencyOrCas": "Mandatory Idempotency-Key + terminal outbox trigger protection"
    },
    "externalCredentialBlocker": {
      "blocked": true,
      "provider": "RAZORPAYX_PAYOUT_BANKING",
      "missingEnvVars": [
        "RAZORPAYX_KEY_ID",
        "RAZORPAYX_KEY_SECRET",
        "RAZORPAYX_ACCOUNT_NUMBER"
      ],
      "honestFallback": "Must NEVER execute or mark live bank release as WIRED without RazorpayX keys + webhook secret; surface 503 / PENDING_PROVIDER_CONFIRMATION"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Self-release rejected 403; expired MFA >300s rejected 403; worker_fee_paise > 0 blocked by CHECK 23514"
      ],
      "playwrightTestAssertions": [
        "ADMIN sees held payout release blocked with honest PENDING_PROVIDER_CONFIRMATION badge until keys configured"
      ]
    }
  },
  {
    "destinationId": "admin.finance.payout-batches",
    "surface": "ADMIN",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "BLOCKED_EXTERNAL_PENDING_PROVISION",
    "apiRoute": {
      "currentMounted": "GET /api/payouts/reconcile (legacy) + GET /api/v1/final-views/admin/utr-reconciliation (waveNApi.ts)",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveNApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/FinalViewsPanel.tsx",
      "zodClientSchema": "src/domain/waveNClient.ts#utrReconciliationResponseSchema"
    },
    "database": {
      "schemaTable": "atithi_v14.payout_outbox, gm25_webhook_idempotency",
      "migrationFile": "db/migrations/001_atithi_v14.sql + db/migrations/033i_gm25_tables_and_rls.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "Required for manual retry/quarantine release",
      "makerChecker": "Dual control on dead-letter retry"
    },
    "externalCredentialBlocker": {
      "blocked": true,
      "provider": "RAZORPAYX_PAYOUT_BANKING",
      "missingEnvVars": [
        "RAZORPAYX_KEY_ID",
        "RAZORPAYX_KEY_SECRET",
        "RAZORPAY_WEBHOOK_SECRET"
      ],
      "honestFallback": "Monitor queue safely on PG16; mark bank dispatch state PENDING_PROVIDER_CONFIRMATION"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Outbox state transitions reject illegal regression from SETTLED; worker_fee_paise = 0"
      ],
      "playwrightTestAssertions": [
        "ADMIN views payout batch counts and [SUBMISSION_UNKNOWN_QUARANTINED] statuses safely"
      ]
    }
  },
  {
    "destinationId": "admin.finance.dead-letter",
    "surface": "ADMIN",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/finance-reports/dead-letter-review (waveJApi.ts) + GET /api/v1/governance/dead-letter (waveFApi.ts)",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveJApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/FinanceReportsPanel.tsx + src/components/GovernanceOpsPanel.tsx",
      "zodClientSchema": "src/domain/waveJClient.ts#deadLetterReviewResponseSchema"
    },
    "database": {
      "schemaTable": "atithi_v14.payout_outbox, atithi_product_v1.connector_webhook_events",
      "migrationFile": "db/migrations/001_atithi_v14.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token on requeue",
      "mfaStepUp": "X-MFA-Step-Up for ADMIN replay action",
      "makerChecker": "Required before manual reversal"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "honestFallback": "Read-only dead-letter queue works on PG16; external bank replay requires RazorpayX"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Returns only DEAD_LETTER / FAILED masked summaries; zero raw bank account/PAN tokens"
      ],
      "playwrightTestAssertions": [
        "ADMIN inspects masked payment exception queue cleanly"
      ]
    }
  },
  {
    "destinationId": "admin.finance.credit-notes",
    "surface": "ADMIN",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET/POST /api/v1/commercial/adjustment-notes (server/waveEApi.ts:779-944)",
      "httpMethod": "GET / POST",
      "serverSourceFile": "server/waveEApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/CommercialOpsPanel.tsx",
      "zodClientSchema": "src/domain/waveEClient.ts#gstAdjustmentNoteSchema"
    },
    "database": {
      "schemaTable": "atithi_product_v1.gst_adjustment_notes, atithi_product_v1.gst_invoices",
      "migrationFile": "db/migrations/009_v14_55_wave_e.sql",
      "rlsRequired": "ENABLE + FORCE RLS + advisory lock + append-only trigger"
    },
    "securityGuards": {
      "rbacRoles": [
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin",
      "mfaStepUp": "X-MFA-Step-Up <= 300s recommended for CN/DN issuance",
      "makerChecker": "Invoice creator <> CN approver"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "honestFallback": "PG16 Rule 46 ledger works directly; CA sign-off governs production PDF watermark"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Cumulative CN > gst_invoices.total_paise fails 409 NOTE_EXCEEDS_INVOICE; original invoice never mutated"
      ],
      "playwrightTestAssertions": [
        "ADMIN issues CN <= remaining invoice balance and sees AO{YY}{YY}CN{seq} generated"
      ]
    }
  },
  {
    "destinationId": "admin.tenants.provisioning",
    "surface": "ADMIN",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET/POST /api/wave-u/admin/tenants (server/waveUApi.ts)",
      "httpMethod": "GET / POST",
      "serverSourceFile": "server/waveUApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/AdminControlsPanel.tsx",
      "zodClientSchema": "ADD_TO src/domain/productApiClient.ts#adminTenantProvisionResponseSchema"
    },
    "database": {
      "schemaTable": "tenants, atithi_product_v1.tenant_lifecycle_records",
      "migrationFile": "db/migrations/021_v14_72_wave_u_admin_controls.sql",
      "rlsRequired": "ADMIN-only tenant provisioning with immutable admin_control_audit_log"
    },
    "securityGuards": {
      "rbacRoles": [
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin",
      "mfaStepUp": "Mandatory X-MFA-Step-Up <= 300s",
      "makerChecker": "Tenant creator <> tenant activator"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "BUYER/AGENCY/WORKER/SYSTEM receive 403; every provisioning write logs to admin_control_audit_log"
      ],
      "playwrightTestAssertions": [
        "ADMIN creates/inspects tenant lifecycle state after MFA step-up"
      ]
    }
  },
  {
    "destinationId": "admin.access.invitations",
    "surface": "ADMIN",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "PARTIAL (table exists; add GET/POST /api/v1/admin/invitations using server/v4SingleUseTokenLifecycle.ts)",
      "httpMethod": "GET / POST",
      "serverSourceFile": "server/v4SingleUseTokenLifecycle.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/UserDirectoryPanel.tsx",
      "zodClientSchema": "ADD_TO src/domain/productApiClient.ts#invitationListResponseSchema"
    },
    "database": {
      "schemaTable": "atithi_product_v1.invitations",
      "migrationFile": "db/migrations/004_v14_29_product_v1.sql",
      "rlsRequired": "ENABLE + FORCE RLS; store SHA-256 token digest only"
    },
    "securityGuards": {
      "rbacRoles": [
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin",
      "mfaStepUp": "Mandatory X-MFA-Step-Up when inviting ADMIN role",
      "makerChecker": "Single-use invite digest + zero SYSTEM role"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": "WHATSAPP_MSG91_OTP_DISPATCH (optional email/SMS dispatch)",
      "honestFallback": "Returns invite path locally for copy-paste if SMTP/MSG91 unconfigured; never sends fake emails"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Invite DB row stores 64-char SHA-256 digest, never raw token; role='SYSTEM' rejected"
      ],
      "playwrightTestAssertions": [
        "ADMIN issues BUYER/AGENCY invite link cleanly with copyable token notice"
      ]
    }
  },
  {
    "destinationId": "buyer.disputes.new-case",
    "surface": "BUYER",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "POST /api/v1/disputes/cases (server/waveIApi.ts)",
      "httpMethod": "POST",
      "serverSourceFile": "server/waveIApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/DisputesOpsPanel.tsx",
      "zodClientSchema": "src/domain/waveIClient.ts#disputeCaseSchema"
    },
    "database": {
      "schemaTable": "atithi_product_v1.dispute_cases, atithi_product_v1.dispute_events",
      "migrationFile": "db/migrations/013_v14_60_wave_i_disputes.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "BUYER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin",
      "mfaStepUp": "ADMIN MFA on dispute arbitration resolution",
      "makerChecker": "Dispute filer <> arbitrator; SHA-256 evidence digest verified via server/v4DisputeEvidencePackVerifier.ts"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Invalid SHA-256 digest or raw PII in notes fails 400; workerFeePaise = 0 enforced"
      ],
      "playwrightTestAssertions": [
        "BUYER opens new dispute case attached to booking with evidence hash and sees SLA timer"
      ]
    }
  },
  {
    "destinationId": "agency.onboarding.kyb",
    "surface": "AGENCY",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "BLOCKED_EXTERNAL_PENDING_PROVISION",
    "apiRoute": {
      "currentMounted": "GET/PUT /api/v1/onboarding/profile (waveOApi.ts) + POST /api/v1/marketplace/compliance-docs (waveCApi.ts)",
      "httpMethod": "PUT / POST",
      "serverSourceFile": "server/waveOApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/OnboardingOpsPanel.tsx",
      "zodClientSchema": "src/domain/waveOClient.ts#onboardingProfileGetResponseSchema"
    },
    "database": {
      "schemaTable": "atithi_product_v1.onboarding_profiles, atithi_product_v1.agency_compliance_docs",
      "migrationFile": "db/migrations/014_v14_66_wave_o_onboarding.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin",
      "mfaStepUp": "ADMIN MFA to mark KYB VERIFIED",
      "makerChecker": "Agency submits KYB (maker); ADMIN approves (checker)"
    },
    "externalCredentialBlocker": {
      "blocked": true,
      "provider": "DIGILOCKER_SETU_SUREPASS_KYC_KYB",
      "missingEnvVars": [
        "NOT_PRESENT_IN_SERVER_ENV"
      ],
      "honestFallback": "Automated GSTIN/CIN/DigiLocker API lookup is unprovisioned; MUST remain masked manual submission + PENDING_PROVIDER_CONFIRMATION"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Raw PAN/Aadhaar rejected in onboarding notes; agency cannot self-approve KYB status to VERIFIED"
      ],
      "playwrightTestAssertions": [
        "AGENCY sees honest manual KYB submission status + PENDING_PROVIDER_CONFIRMATION for auto-KYB"
      ]
    }
  },
  {
    "destinationId": "agency.onboarding.bank",
    "surface": "AGENCY",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "BLOCKED_EXTERNAL_PENDING_PROVISION",
    "apiRoute": {
      "currentMounted": "MISSING dedicated verified bank-account change route (masked validation exists in server/v4BankUpiValidationGuard.ts)",
      "httpMethod": "POST",
      "serverSourceFile": "server/v4BankUpiValidationGuard.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/OnboardingOpsPanel.tsx",
      "zodClientSchema": "ADD_TO src/domain/waveOClient.ts#settlementBankRequestSchema"
    },
    "database": {
      "schemaTable": "atithi_product_v1.onboarding_profiles, atithi_product_v1.unified_approval_decisions",
      "migrationFile": "db/migrations/014_v14_66_wave_o_onboarding.sql",
      "rlsRequired": "ENABLE + FORCE RLS + store IFSC + masked last4 ONLY"
    },
    "securityGuards": {
      "rbacRoles": [
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin",
      "mfaStepUp": "Mandatory X-MFA-Step-Up on ADMIN bank-change activation",
      "makerChecker": "Agency maker + distinct ADMIN checker before payout bank change applies"
    },
    "externalCredentialBlocker": {
      "blocked": true,
      "provider": "RAZORPAYX_PAYOUT_BANKING / DIGILOCKER_SETU_SUREPASS_KYC_KYB",
      "missingEnvVars": [
        "RAZORPAYX_KEY_ID",
        "RAZORPAYX_KEY_SECRET"
      ],
      "honestFallback": "Automated penny-drop name match unprovisioned; MUST NOT mark bank account auto-verified"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Invalid IFSC fails v4BankUpiValidationGuard; raw bank account number never logged"
      ],
      "playwrightTestAssertions": [
        "AGENCY submits masked bank account change request; shows Dual-Control + External Penny-Drop Pending"
      ]
    }
  },
  {
    "destinationId": "worker.scan.offline-queue",
    "surface": "WORKER",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/wave-r/offline-queue-status (waveRApi.ts) + POST /api/v1/assignments/:id/clock (productApi.ts)",
      "httpMethod": "GET / POST",
      "serverSourceFile": "server/waveRApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx (queue engine src/domain/offlineActionQueue.ts already live)",
      "targetUiPanelFile": "src/components/OfflineQrTokenCard.tsx + src/components/QrCameraScannerPanel.tsx",
      "zodClientSchema": "src/domain/waveRClient.ts#offlineQueueStatusSchema"
    },
    "database": {
      "schemaTable": "atithi_product_v1.attendance_events, gm25_supervised_offline_recoveries",
      "migrationFile": "db/migrations/033i_gm25_tables_and_rls.sql",
      "rlsRequired": "ENABLE + FORCE RLS"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token on replay sync",
      "mfaStepUp": "NONE",
      "makerChecker": "Expired >15m queued scan triggers supervised recovery (worker <> supervisor)"
    },
    "externalCredentialBlocker": {
      "blocked": false
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Idempotent reconnect replay produces 1 attendance row (409 on replay); >15m outage routes to supervised recovery"
      ],
      "playwrightTestAssertions": [
        "Airplane-mode QR scan queues locally, displays pending count, syncs once upon online reconnect without double attendance"
      ]
    }
  },
  {
    "destinationId": "worker.earnings.status",
    "surface": "WORKER",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/wave-s/worker/payout-tracker (server/waveSApi.ts)",
      "httpMethod": "GET",
      "serverSourceFile": "server/waveSApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/FinalSixOpsPanel.tsx",
      "zodClientSchema": "src/domain/waveSClient.ts#payoutTrackerListSchema"
    },
    "database": {
      "schemaTable": "atithi_product_v1.worker_payout_trackers",
      "migrationFile": "db/migrations/018_v14_70_wave_s_final_six.sql",
      "rlsRequired": "ENABLE + FORCE RLS scoped by tenant_id + worker_user_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie session auth",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": "RAZORPAYX_PAYOUT_BANKING (for live UTR settling only)",
      "honestFallback": "UI/API status tracker reads PG16 directly and honestly labels unconfigured rails as PENDING_PROVIDER_CONFIRMATION"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "Strictly workerFeePaise='0', direct bank DBT mode only; zero wallet strings"
      ],
      "playwrightTestAssertions": [
        "WORKER sees shift->verified->bank DBT status stages with ₹0 fee on 375px viewport"
      ]
    }
  },
  {
    "destinationId": "worker.account.language",
    "surface": "WORKER",
    "originMainStatus": "NOT_AVAILABLE",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET/PUT /api/v1/onboarding/locale (server/waveOApi.ts)",
      "httpMethod": "PUT",
      "serverSourceFile": "server/waveOApi.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/components/OnboardingOpsPanel.tsx + LanguageSelectorPill in src/views/ProductShellView.tsx",
      "zodClientSchema": "src/domain/waveOClient.ts#localePreferenceSchema"
    },
    "database": {
      "schemaTable": "atithi_product_v1.user_locale_preferences",
      "migrationFile": "db/migrations/014_v14_66_wave_o_onboarding.sql",
      "rlsRequired": "ENABLE + FORCE RLS scoped by tenant_id + user_id"
    },
    "securityGuards": {
      "rbacRoles": [
        "WORKER",
        "BUYER",
        "AGENCY",
        "ADMIN"
      ],
      "csrfAndOrigin": "Cookie + X-CSRF-Token + Origin on PUT",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "honestFallback": "Requires wiring ta/kn dictionaries in src/i18n/index.tsx before claiming 5-locale UI parity"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "User A cannot update User B locale preference; unsupported locale fails 400"
      ],
      "playwrightTestAssertions": [
        "WORKER switches en/te/hi (+ ta/kn when i18n bundles wired) and preference persists across reload"
      ]
    }
  },
  {
    "destinationId": "public.hotels.demo",
    "surface": "PUBLIC",
    "originMainStatus": "NOT_AVAILABLE (tested in e2e/v4PendingPublicCatalog.spec.ts)",
    "targetStatus": "WIRED",
    "apiRoute": {
      "currentMounted": "GET /api/v1/public/catalog/hotels-demo (catalog) + ADD POST /api/v1/public/intake (server/gm25/gm25SqlBuilders.ts)",
      "httpMethod": "GET / POST",
      "serverSourceFile": "server/gm25/gm25SqlBuilders.ts"
    },
    "uiPanel": {
      "currentUiFile": "src/components/PendingDestinationBlueprint.tsx",
      "targetUiPanelFile": "src/views/LandingPage.tsx (Request Walkthrough drawer)",
      "zodClientSchema": "ADD_TO src/domain/waveRClient.ts#publicIntakeSubmissionSchema"
    },
    "database": {
      "schemaTable": "gm25_public_intake_submissions",
      "migrationFile": "db/migrations/033i_gm25_tables_and_rls.sql",
      "rlsRequired": "Pre-tenant table storing masked phone/email + SHA-256 contact_hash_sha256 ONLY"
    },
    "securityGuards": {
      "rbacRoles": [
        "PUBLIC"
      ],
      "csrfAndOrigin": "Origin allowlist + sliding window rate limit + Idempotency-Key",
      "mfaStepUp": "NONE",
      "makerChecker": "NONE"
    },
    "externalCredentialBlocker": {
      "blocked": false,
      "provider": "WHATSAPP_MSG91_OTP_DISPATCH (optional notification)",
      "honestFallback": "DB intake succeeds on PG16 storing masked contact + SHA-256 hash; SMS/WhatsApp ack skipped if WHATSAPP_ACCESS_TOKEN unset"
    },
    "testAssertions": {
      "pg16TestAssertions": [
        "DB CHECK rejects raw unmasked phone/email; duplicate Idempotency-Key blocked; locale enforced in (en,te,hi,ta,kn)"
      ],
      "playwrightTestAssertions": [
        "e2e/v4PendingPublicCatalog.spec.ts: hotels-demo returns 200; intake form shows confirmation reference without leaking PII"
      ]
    }
  }
]
```
