# Worker Credential Expiry & Assignment Eligibility Policy

Specification for `server/v4WorkerDocumentExpiryGuard.ts`.

## 1. Mandatory Credential Matrix by Hospitality Role

| Role Category | Mandatory Credentials | Blocked On | Warning Window |
| --- | --- | --- | --- |
| `FOH_BANQUET` | `POLICE_VERIFICATION`, `FIRST_AID`, `AGE_18_ATTESTATION`, `BANK_DBT_VERIFIED` | `MISSING_*`, `EXPIRED_*`, `REVOKED_*`, `<18` | `<= 30 days` (`EXPIRING_SOON_30D`) |
| `KITCHEN_PREP` | `FSSAI_FOOD_HANDLER`, `POLICE_VERIFICATION`, `FIRE_SAFETY`, `AGE_18_ATTESTATION`, `BANK_DBT_VERIFIED` | `MISSING_*`, `EXPIRED_*`, `REVOKED_*`, `<18` | `<= 30 days` (`EXPIRING_SOON_30D`) |
| `HOUSEKEEPING` | `POLICE_VERIFICATION`, `FIRST_AID`, `AGE_18_ATTESTATION`, `BANK_DBT_VERIFIED` | `MISSING_*`, `EXPIRED_*`, `REVOKED_*`, `<18` | `<= 30 days` (`EXPIRING_SOON_30D`) |
| `STEWARDING` | `FSSAI_FOOD_HANDLER`, `POLICE_VERIFICATION`, `AGE_18_ATTESTATION`, `BANK_DBT_VERIFIED` | `MISSING_*`, `EXPIRED_*`, `REVOKED_*`, `<18` | `<= 30 days` (`EXPIRING_SOON_30D`) |

## 2. Age-18+, Privacy & Renewal SLAs
- **Strict Calendar Age Check**: `dobIso` (`YYYY-MM-DD`) is verified against exact calendar and leap-year rules (`parseStrictCalendarDate`) as of explicit `asOfUtcIso`. Workers under 18 receive `BLOCKED` (`UNDERAGE_WORKER_BLOCKED`).
- **Zero Raw PII/DOB Exposure**: Returned `WorkerEligibilityResult` payloads, blocker codes, and `WorkerCredentialGuardError` messages never echo raw `dobIso`, Aadhaar, PAN, or bank account numbers.
- **30-Day Renewal SLA (`EXPIRING_SOON_30D`)**: Credentials expiring within 30 days (`asOf < expiresAt <= asOf + 30d`) trigger proactive `EXPIRING_SOON_30D:<CRED>` alerts to the `AGENCY` and `ADMIN` operators while keeping active shift assignments unblocked until actual expiry.
- **Revocation Priority**: Any revoked credential (`revoked: true`) produces `REVOKED` / `BLOCKED` immediately regardless of future expiry timestamps.

## 3. External eKYC & Police Verification API Gates
- Document expiry evaluation operates deterministically on verified DB metadata (`verified: true`), while **live upstream verification** remains gated behind `v4VendorCredentialGate`:
  - `EKYC_VERIFICATION`: Requires live `EKYC_PROVIDER_API_KEY`, `EKYC_PROVIDER_API_SECRET`, `EKYC_AGENCY_CODE`, and `EKYC_WEBHOOK_SECRET` before trusting remote eKYC/Aadhaar OKYC assertions (`503 PROVIDER_UNCONFIGURED` when unset).
  - `POLICE_VERIFICATION`: External state police clearance portals require agency-uploaded challan/acknowledgement verification before flipping `verified: true`.
  - `BANK_DBT_VERIFIED`: Penny-drop / bank verification for ₹0-fee direct worker DBT requires `RAZORPAYX_PAYOUT` live credentials.
