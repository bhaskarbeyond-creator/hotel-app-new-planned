# NOT_AVAILABLE 43 — Forensic Triage (read-only)

**Scope:** every `deliveryStatus === 'NOT_AVAILABLE'` destination in `src/navigation/manifest.ts`.
**Census:** **43** = ADMIN 17 + BUYER 9 + AGENCY 5 + WORKER 9 + PUBLIC 3.
**Nature:** read-only forensic audit. **No manifest, route, table or promotion was changed.**
`VERIFIED` stays **0/288**; nothing here promotes a destination to `WIRED`/`VERIFIED`.

## 1. Method

`NOT_AVAILABLE` is computed in `src/navigation/manifest.ts` (`planned()`):
`resolveGm25Entry(id) ? 'INTEGRATION_PENDING' : WAVE_C_STATIC_IDS.has(id) ? 'STATIC_LOCAL' : 'NOT_AVAILABLE'`.
Enumeration is machine-derived, not hand-listed:

```bash
npx tsx -e "import {NAVIGATION_MANIFEST} from './src/navigation/manifest';
for (const m of NAVIGATION_MANIFEST) for (const d of m.destinations)
  if (d.deliveryStatus==='NOT_AVAILABLE') console.log(m.surface, d.id);"
# -> 43 rows; ADMIN 17 | AGENCY 5 | BUYER 9 | PUBLIC 3 | WORKER 9
```

All 43 carry `capabilityStatus: 'PLANNED_BACKEND'` and `verificationStatus: 'UNVERIFIED'`.

## 2. Sources of truth

| Source | Used for |
|---|---|
| `src/navigation/manifest.ts` | id, surface, module, `capabilityStatus` |
| `docs/FINAL_86_STUB_DISPOSITION_MATRIX.md` | per-id **disposition** + external gate tokens (house of record) |
| `docs/STUB_TO_WIRED_BATCH2_NOT_AVAILABLE_AUDIT.md`, `docs/STUB_TO_WIRED_BATCH3_BUYER_WORKER_AUDIT.md` | per-id backend route/table audit (`server/*.ts` + `db/migrations/*.sql`) |
| `docs/BATCH14_15_REMAINING_86_STUB_TRIAGE_SPEC.md` | vNext wave grouping, external-gate names |
| `docs/PG16_MISSING_TABLE_QUERY_AUDIT.md` | table-existence confirmations |

## 3. Counts

| Surface | Destinations | | Class | Count | | Effort | Count |
|---|---:|---|---|---:|---|---|---:|
| ADMIN | 17 | | VENDOR-GATED | 9 | | S | 7 |
| BUYER | 9 | | MISSING-CODE | 18 | | M | 8 |
| AGENCY | 5 | | DEFERRED-vNext | 15 | | L | 3 |
| WORKER | 9 | | STATIC / NO-TABLE-BY-DESIGN | 1 | | DEFER | 25 |
| PUBLIC | 3 | | | | | | |
| **Total** | **43** | | **Total** | **43** | | **Total** | **43** |

## 4. Per-surface triage

### ADMIN — 17

| id | Backend route / table that already exists | Class | Effort |
|---|---|---|---|
| `admin.approvals.payout-releases` | none (blueprint only) | VENDOR-GATED (RAZORPAYX_DBT) | DEFER |
| `admin.finance.payout-batches` | none — table `atithi_v14.payout_outbox` exists, no admin read route | VENDOR-GATED (RAZORPAYX_DBT) | DEFER |
| `admin.finance.dead-letter` | table `atithi_v14.payout_outbox` + `server/payoutWorker.ts`; **no** admin read route | VENDOR-GATED (RAZORPAYX_DBT) | DEFER |
| `admin.finance.credit-notes` | **yes** — live GST CN/DN issuance (`server/waveEApi.ts`); panel bound to read-only `FinanceReportsPanel.tsx` | MISSING-CODE (wrong-panel binding) | M |
| `admin.disputes.preventive-actions` | none (blueprint only) | DEFERRED-vNext (V4-08H / 035) | DEFER |
| `admin.compliance.retention` | partial — `waveFApi` stores `statutory_retention_until`; no policy CRUD | MISSING-CODE | M |
| `admin.governance.rbac-matrix` | manual register only (`opsEngineConfig.ts` `G1`) | MISSING-CODE | L |
| `admin.governance.rls-register` | manual register only (`G2`); no table by design | STATIC / NO-TABLE-BY-DESIGN | DEFER |
| `admin.governance.risk-register` | blueprint + `O-03` red-flag playbook in `OpsEnginePanel` only | MISSING-CODE | M |
| `admin.adapters.webhooks` | inbound only (`/api/v1/webhooks/razorpayx-settlement`); no delivery-log route | VENDOR-GATED (DLT_TEMPLATE_APPROVAL, EXTERNAL_PEN_TEST_SIGN_OFF) | DEFER |
| `admin.adapters.messaging` | none (no SMS/WhatsApp provider surface) | VENDOR-GATED (DLT_TEMPLATE_APPROVAL, EXTERNAL_PEN_TEST_SIGN_OFF) | DEFER |
| `admin.adapters.payments` | partial — `server/razorpayPayments.ts`; no admin rail-health route | VENDOR-GATED (RAZORPAY_NPCI_DBT_GATE) | DEFER |
| `admin.adapters.api-clients` | none (no registry table or route) | VENDOR-GATED (DLT_TEMPLATE_APPROVAL, EXTERNAL_PEN_TEST_SIGN_OFF) | DEFER |
| `admin.access.invitations` | partial — `server/v4SingleUseTokenLifecycle.ts`, `004_v14_29_product_v1`; no invite-issuance route | MISSING-CODE | M |
| `admin.access.audit-stream` | partial — `/api/wave-u/admin/control-audit` (`waveUApi.ts:67`) | MISSING-CODE | S |
| `admin.access.mfa-policy` | partial — `server/adminMfa.ts` + `AdminMfaPanel` (rendered inside `active-sessions`) | MISSING-CODE (relocate + policy surface) | S |
| `admin.access.ip-rules` | partial — `server/v4CidrLockoutGuard.ts` (lockout only); no tenant CIDR-allowlist schema | MISSING-CODE | L |

### BUYER — 9

| id | Backend route / table that already exists | Class | Effort |
|---|---|---|---|
| `buyer.invoices.fy-schedule` | partial — `/api/v1/finance-reports/monthly-gst` (`waveJApi.ts`) is ADMIN-only (403 for BUYER) | MISSING-CODE (scope + schedule) | M |
| `buyer.invoices.gst-downloads` | partial — `server/invoicePdf.ts` (`caApproved` gate + `DRAFT_TAX_BANNER`) | MISSING-CODE | S |
| `buyer.invoices.purchase-orders` | none — no PO number or cost-centre field in `bookings` / `gst_invoices` | MISSING-CODE | L |
| `buyer.invoices.credit-notes` | **yes** — `GET /api/v1/commercial/notes` (CN/DN, `waveEApi.ts:780`) | MISSING-CODE (wire panel) | S |
| `buyer.disputes.new-case` | **yes** — `POST /api/v1/disputes/cases` (`waveIApi.ts`, BUYER/AGENCY/ADMIN) | DEFERRED-vNext | DEFER |
| `buyer.disputes.sla-status` | partial — `waveIApi.ts:41` records the 72-hour SLA deadline; no panel | DEFERRED-vNext | DEFER |
| `buyer.disputes.outcomes` | **yes** — `GET /api/v1/disputes/cases?status=CLOSED` + `/api/v1/disputes/split` (55/45) | DEFERRED-vNext | DEFER |
| `buyer.disputes.appeals` | **yes** — `PATCH /api/v1/disputes/cases/:id` + `GET /api/v1/disputes/cases/:id/events` | DEFERRED-vNext | DEFER |
| `buyer.compliance.safety` | partial — `posh_acknowledgements` in `waveDApi.ts`; no buyer-facing tracker | DEFERRED-vNext | DEFER |

### AGENCY — 5

| id | Backend route / table that already exists | Class | Effort |
|---|---|---|---|
| `agency.onboarding.bank` | partial — settlement-account tables (`001_atithi_v14`, `018_v14_70_wave_s`); onboarding flow credential-gated | VENDOR-GATED (RAZORPAY_NPCI_DBT_GATE) | DEFER |
| `agency.onboarding.go-live` | partial — `server/v4FinalAgencyOpsApi.ts`, `033x_canonical_effects_b` tables | MISSING-CODE (checklist spans EKYC + RazorpayX + EPFO/ESIC) | M |
| `agency.settlements.invoices` | **yes** — `/api/v1/commercial/invoices`; cross-role 403 bug on the bound panel | MISSING-CODE | S |
| `agency.settlements.holds` | partial — `server/financeControlsApi.ts` + payout tables; no held-adjustment read route | VENDOR-GATED (RAZORPAY_NPCI_DBT_GATE) | DEFER |
| `agency.reliability.actions` | none (blueprint only) | DEFERRED-vNext | DEFER |

### WORKER — 9

| id | Backend route / table that already exists | Class | Effort |
|---|---|---|---|
| `worker.earnings.overtime` | partial — `GET /api/v1/core-ops/overtime` (`wavePApi.ts:664`) rejects WORKER | MISSING-CODE (WORKER-scoped view) | M |
| `worker.earnings.history` | partial — `W-08` lifetime counts only; no monthly completed-shift statement | MISSING-CODE | M |
| `worker.trust.documents` | **yes** — `GET/POST /api/v1/pilot-ops/worker-kyc` (`server/pilotOpsApi.ts`, masked last-4) | MISSING-CODE (wire panel) | S |
| `worker.trust.support` | **yes** — `GET/POST /api/v1/trust/grievances` (`waveDApi.ts:680-791`, WORKER-scoped) | DEFERRED-vNext | DEFER |
| `worker.safety.emergency` | partial — `POST /api/v1/trust/sos` logs the trigger; no per-venue security-contact data | DEFERRED-vNext | DEFER |
| `worker.safety.check-in` | none — `attendance_events` ends at shift `CHECKOUT`; no safe-arrival entity | DEFERRED-vNext | DEFER |
| `worker.safety.training` | none — no refresher/quiz completion schema or API | DEFERRED-vNext | DEFER |
| `worker.account.data-copy` | partial — `POST /api/v1/governance/dpdp-requests` (`waveFApi.ts:566`) + `GET /api/wave-s/dpdp/requests/...` | MISSING-CODE | S |
| `worker.account.help` | static only — `ProductShellView.tsx:3685-3711` roadmap list; no backend | DEFERRED-vNext | DEFER |

### PUBLIC — 3

| id | Backend route / table that already exists | Class | Effort |
|---|---|---|---|
| `public.agencies.apply` | none — partner-intake form | DEFERRED-vNext (LEGAL_DPDP_PRIVACY_SIGN_OFF) | DEFER |
| `public.access.invite` | none — invite-acceptance intake | DEFERRED-vNext (LEGAL_DPDP_PRIVACY_SIGN_OFF) | DEFER |
| `public.access.status` | none — static service-availability catalog | DEFERRED-vNext (LEGAL_DPDP_PRIVACY_SIGN_OFF) | DEFER |

## 5. Legend

**Class** (derived from the disposition matrix, mapped to the three triage axes):

| Class | Meaning | Rows |
|---|---|---:|
| `VENDOR-GATED` | Blocked on an external credential / sign-off (RazorpayX DBT, NPCI escrow, CA SAC-TDS, DPDP legal, EKYC, DLT, external pen-test). Code alone cannot close it. | 9 |
| `MISSING-CODE` | The contract is decided; the route/table/panel is missing or mis-bound in **this** repo. Actionable in-house. | 18 |
| `DEFERRED-vNext` | Held for a later wave (`FEATURE_HELD_PENDING_035`, V4-08H) or legal sign-off. | 15 |
| `STATIC / NO-TABLE-BY-DESIGN` | Deliberately table-less (`NO_TABLE_BY_DESIGN`). | 1 |

**Effort bucket:** `S` ≤ 1 day (wire an existing route into the right panel + guard) · `M` ≤ 1 sprint
(new endpoint or scoped view + schema + panel + tests) · `L` > 1 sprint (new schema, cross-role
policy surface, or finance/tax/compliance semantics) · `DEFER` (not actionable until the named
gate clears — no engineering estimate is honest yet).

## 6. Notes and caveats

- **Disposition counts are inherited, not re-derived:** `EXTERNAL_VENDOR_CREDENTIAL` 9,
  `NEEDS_DECISION_OR_PRODUCT_WORK` 18, `FEATURE_HELD_PENDING_035` 12,
  `PUBLIC_STATIC_OR_CATALOG` 3, `NO_TABLE_BY_DESIGN` 1 → 43.
- 17 of the 18 `MISSING-CODE` rows **also** carry an open external gate
  (`CA_SAC_TDS_SIGN_OFF`, `DPDP_LEGAL_SIGN_OFF`, `PILOT_ENTITY_INCORPORATION_GATE`,
  `RAZORPAY_NPCI_DBT_GATE`). Effort is the *code* estimate; the gate is a separate blocker.
- 8 of the 43 already have a **live** route behind them (`buyer.disputes.new-case`,
  `buyer.disputes.outcomes`, `buyer.disputes.appeals`, `buyer.invoices.credit-notes`,
  `agency.settlements.invoices`, `worker.trust.documents`, `worker.trust.support`,
  `admin.finance.credit-notes`) — these are the cheapest promotions, each still needing
  Playwright + live-PG16 evidence per `scripts/check-not-available-promotion-ready.mjs`.
- **Promotion stays closed here.** A destination may leave `NOT_AVAILABLE` only with live PG16 +
  Playwright evidence; `scripts/check-not-available-promotion-ready.mjs` forbids fake promotion.
- This document is **read-only**: `src/navigation/manifest.ts`, `scripts/check-ui-rollout-gates.mjs`
  and every protected blob are untouched, and the 288-destination metric is unchanged
  (`VERIFIED = 0/288`).
