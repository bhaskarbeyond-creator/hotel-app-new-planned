# AtithiOps V4 — DPDP Act 2023 DSAR Operational Runbook

> **Implementation Guard:** `server/v4DpdpDsarWorkflowGuard.ts` (`10/10` unit tests verified offline). Live database persistence, automated identity OTP delivery, and external Grievance Officer portal workflows depend on environment wiring and formal legal-counsel review.

---

## 1. Strict 4-Role Access & Maker-Checker Matrix

AtithiOps strictly permits four operational roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`). Legacy/non-standard roles are rejected fail-closed.

| Role | Self-Service Maker (`submitDsarRequest`) | Checker / Approver (`transitionDsarWorkflow`) | MFA Step-Up Required | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `WORKER` | Allowed | Denied | N/A | Files own Access / Correction / Erasure / Grievance |
| `AGENCY` | Allowed | Denied | N/A | Files agency principal DSAR under tenant scope |
| `BUYER` | Denied (use Checker) | Allowed (`maker !== checker`) | **Mandatory (`<= 15m`)** | Verifies venue/buyer-scoped records within own tenant |
| `ADMIN` | Denied (use Checker) | Allowed (`maker !== checker`) | **Mandatory (`<= 15m`)** | Executes identity check, export, redaction & legal hold |

---

## 2. State Machine & Mandatory SLA Targets

```text
SUBMITTED ──▶ IDENTITY_PENDING ──▶ IDENTITY_VERIFIED ──▶ PROCESSING ──┬──▶ COMPLETED
                    │                     │                           ├──▶ LEGAL_HOLD_PARTIAL
                    └─────────────────────┴───────────────────────────┴──▶ REJECTED
```

- **Acknowledgement SLA:** `<= 72 hours` from `submittedAtIso` (`SUBMITTED -> IDENTITY_PENDING`).
- **Resolution SLA:** `<= 30 days` from `submittedAtIso` (terminal `COMPLETED | LEGAL_HOLD_PARTIAL | REJECTED`).
- **Idempotency:** Duplicate `(tenantId, subjectPseudoId, idempotencyKey)` replays return identical `receiptSha256`; mismatched payloads with a reused key fail with `IDEMPOTENCY_CONFLICT`.

---

## 3. Statutory Indian Retention Carve-Out vs. Redaction

When executing `ERASURE` for a worker or agency principal with completed paid shifts or tax filings, transitioning to `COMPLETED` is blocked (`STATUTORY_RETENTION_REQUIRES_LEGAL_HOLD`). The request MUST transition to `LEGAL_HOLD_PARTIAL`:

| Data Category | Final Disposition | Statutory Basis | Storage Format Post-Erasure |
| :--- | :--- | :--- | :--- |
| Contact Phone & Email | **Redacted / Purged** | DPDP Act 2023 Sec 12 | Removed (`[REDACTED_*]` in logs) |
| Biometric / KYC Blobs & Address | **Redacted / Purged** | DPDP Act 2023 Sec 12 | Removed |
| Bank Account, IFSC & UPI Handles | **Redacted / Purged** | DPDP Act 2023 Sec 12 | Removed (future DBT blocked) |
| GST Invoices (`GST_INVOICE_LEDGER`) | **Retained (Legal Hold)** | CGST Act Sec 36 (`6 yrs`) | Pseudonymized token only |
| TDS Withholding (`TDS_TAX_LEDGER`) | **Retained (Legal Hold)** | Income Tax Act (`8 yrs`) | Pseudonymized token only |
| EPFO / ESIC (`EPFO_ESIC_LEDGER`) | **Retained (Legal Hold)** | EPF & MP / ESIC Acts (`8 yrs`) | Pseudonymized token only |
| Payroll Settlements (`PAYROLL_SETTLEMENT_LEDGER`) | **Retained (Legal Hold)** | Code on Wages (`5 yrs`) | BigInt Paise + pseudonymized token |
| Immutable Audit Trail (`IMMUTABLE_AUDIT_LEDGER`) | **Retained (Legal Hold)** | CERT-In / DPDP Sec 8(7) | SHA-256 hash chain + scrubbed notes |

---

## 4. Unverified / External Sign-Off Gates (Honest Disclosure)

Before production cutover, the following remain **EXTERNAL_LEGAL_GATED** and require human sign-off:
1. **External Indian Legal Counsel Review:** Final DPDP Act 2023 notice wording, Grievance Officer escalation SLA, and minor/verifiable-consent thresholds (`pending external sign-off`).
2. **DPO / Grievance Officer Appointment:** Designated India Grievance Officer contact published on `public.security.dpdp` (`pending external sign-off`).
3. **Production Storage Purge Worker & Backup Tombstoning:** Live PG16 redaction job + object-storage KYC purge webhook verification against live PG16/S3 (`pending live environment`).
