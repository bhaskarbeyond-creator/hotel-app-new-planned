# AtithiOps V4 — Tenant & Agency Suspension / Offboarding Playbook

Operational governance runbook enforced by `server/v4TenantSuspensionCascade.ts` for controlled freezing, suspension, reactivation, and archival of Buyer tenants and Staffing Agencies across India.

---

## 1. Lifecycle State Machine

```
ACTIVE ──► SOFT_FROZEN ──► SUSPENDED ──► OFFBOARDING ──► ARCHIVED (terminal)
   ▲            │              │
   └────────────┴──────────────┘  (Reactivation with compliance clearance)
```

| State | Bookings | Active Shifts & Worker DBT | Sessions / API Keys / Webhooks |
|---|---|---|---|
| `ACTIVE` | Allowed | Normal | Active |
| `SOFT_FROZEN` | **Blocked** | **Allowed to drain** cleanly | Active (read & closeout allowed) |
| `SUSPENDED` | **Blocked** | Must be `0` active & `0n` unsettled | **Revoked / Disabled** |
| `OFFBOARDING` | **Blocked** | Must be `0` active & `0n` unsettled | **Revoked / Disabled** |
| `ARCHIVED` | **Blocked (Terminal)** | Permanently `0` | **Permanently Revoked** |

---

## 2. Fail-Closed Settlement & Dual-Control Gates

1. **In-Flight & DBT Settlement Holds**: Moving into `SUSPENDED`, `OFFBOARDING`, or `ARCHIVED` fails closed with `IN_FLIGHT_SHIFT` or `UNSETTLED_PAYOUT` whenever any shift is active or any BigInt worker DBT balance `> 0n` remains unsettled. Always transition `ACTIVE -> SOFT_FROZEN` first to block new bookings while existing worker payouts clear at `₹0` worker fee.
2. **Dual-Control ADMIN MFA**:
   - Strictly `4` platform roles (`ADMIN | BUYER | AGENCY | WORKER` — zero `SYSTEM`/`OPERATOR`).
   - Both maker and checker must hold `ADMIN`, `makerActorId !== checkerActorId`, and checker must hold a verified MFA step-up grant (`checkerMfaGrantId`).
3. **Immutable Statutory Ledgers**: `tax_gst_tds_ledger`, `epfo_esic_compliance_ledger`, `worker_dbt_zero_fee_payouts`, and `audit_digest_chain` remain locked **read-only (`8` years, `legalHold: true`)** across every state including `ARCHIVED`.

---

## 3. Reactivation & External Legal / Dispute Sign-Off Gates

- **Reactivation (`SOFT_FROZEN | SUSPENDED -> ACTIVE`)**: Requires verified `reactivationClearanceId` confirming dispute settlement, valid EPFO/ESIC/FSSAI/PSARA compliance docs, and dual-control `ADMIN` approval.
- **External Sign-Off Gate Before `OFFBOARDING -> ARCHIVED`**: Legal & Finance must sign off in writing that zero open GST credit notes, statutory EPFO/ESIC notices, RazorpayX chargebacks, or Rule 14 grievances remain open prior to executing final archival.
