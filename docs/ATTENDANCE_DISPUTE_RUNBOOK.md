# AtithiOps V4 — Attendance Dispute & Evidence Runbook

## 1. Dispute Lifecycle State Machine
```
OPEN ──► AGENCY_REVIEW ──► EVIDENCE_SUBMITTED ──► RESOLVED_PAID | RESOLVED_UPHELD
  │            │                    │
  └────────────┴────────────────────┴──► ESCALATED_ADMIN ──► RESOLVED_PAID | RESOLVED_UPHELD
```
- **48-Hour Filing SLA:** Disputes filed `> 48h` after `shiftEndUtcIso` automatically stamp `FILING_SLA_48H_EXCEEDED` for Admin SLA auditing without silently stripping statutory wage protections.
- **INR BigInt Paise & Zero Fee:** All payout math executes in integer `BigInt` paise (`(minutes * hourlyRatePaise) / 60n`), forbidding negative payout balances, custodial wallets, or worker deductions (`workerFeePaise === 0n`).

## 2. Evidence & Wage-Cut Safeguards
1. **Immutable SHA-256 Evidence (`evidenceSha256`):** Transitioning to `EVIDENCE_SUBMITTED` or proposing any hours reduction (`approved < claimed`) requires a 64-character SHA-256 digest of biometric/GPS check-in/out logs or supervisor sign-off sheets stored in object storage.
2. **No Unilateral Buyer Cuts:** A `BUYER` cannot unilaterally reduce worker hours; reductions require independent `AGENCY` or `ADMIN` checker sign-off with case-normalized `makerUserId !== checkerUserId`.
3. **> 2-Hour Adjustment Step-Up:** Any adjustment exceeding `120` minutes (`2h`) requires `checkerRole === 'ADMIN'` with verified MFA (`checkerMfaVerified === true`).

## 3. Labour-Ombudsman & Escalation Notes
- Disputes involving repeated hotel-side non-attestation, alleged retaliation, or withheld shift wages route to `ESCALATED_ADMIN` alongside linked worker grievances (`worker_grievances`) and documented State Labour Commissioner / Lokayukta conciliation pathways.
- Persist `disputeReceiptSha256` on every transition row to preserve an immutable forensic audit trail.
