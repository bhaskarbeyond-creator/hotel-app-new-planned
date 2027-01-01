# AtithiOps V4 — Notification Consent & TRAI DLT Quiet Hours

Multi-channel notification governance (`SMS`, `WHATSAPP`, `PUSH`, `EMAIL`) enforced by `server/v4NotificationPreferenceGuard.ts` across the 4 AtithiOps V4 roles (`ADMIN`, `BUYER`, `AGENCY`, `WORKER`).

---

## 1. Channel & Category Consent Matrix

| Category | Mutable by User? | DPDP Explicit Opt-In Required? | Subject to `21:00–09:00 IST` Quiet Hours? | TRAI DND Bypass? |
| :--- | :--- | :--- | :--- | :--- |
| `SAFETY_SOS` | **Locked On** (cannot mute) | Mandatory life-safety baseline | **No** (urgent safety always delivered) | Yes (transactional/emergency route) |
| `PAYOUT_CONFIRMED` | **Locked On** (cannot mute) | Statutory payroll/DBT notice | **No** (transactional confirmation) | Yes (service/transactional DLT template) |
| `SHIFT_MATCH_ALERT` | Yes | **Yes** (`dpdpExplicitOptIn: true` + UTC timestamp) | Operational shift invite only | Service explicit template |
| `COMPLIANCE_REMINDER` | Yes | **Yes** | Operational expiry reminder | Service explicit template |
| `PROMOTIONAL_DIGEST` | Yes | **Yes** | **Strictly Blocked `21:00–09:00 IST`** | **Strictly Blocked if DND = `true`** |

---

## 2. Guard Invariants

- **Mandatory Non-Mutable Alerts:** `SAFETY_SOS` and `PAYOUT_CONFIRMED` cannot be turned off via `updateNotificationPreferences()` (`MANDATORY_CATEGORY_MUTE_FORBIDDEN`).
- **TRAI DLT Quiet Hours (`21:00–09:00 IST`):** Converted deterministically from strict UTC ISO-8601 (`+05:30` offset). Any `PROMOTIONAL_DIGEST` evaluated inside `21:00–09:00 IST` fails with `TRAI_QUIET_HOURS_BLOCK`.
- **Optimistic CAS Versioning:** Updates require `expectedVersion === currentVersion` and emit a deterministic length-prefixed SHA-256 `receiptSha256`.
- **Zero PII Echo:** Preference receipts mask `tenantId` and `userId` to tail 4 characters and reject raw email/phone/PAN/Aadhaar strings in metadata.

---

## 3. External Provider Provisioning Gates (Remaining Outside Repo)

Code validation is complete locally; production delivery remains gated until external vendor accounts are provisioned and smoke-tested:
1. **TRAI DLT Entity & Template Registration:** Approved PE ID, Header IDs, and Content Template IDs for English + regional Indian locales (`en`, `te`, `hi`, `ta`, `kn`).
2. **WhatsApp Business API (WABA) & BSP Webhook Signing:** Verified Business Manager account, opt-in ledger sync, and HMAC webhook verification.
3. **FCM / APNs & Transactional Email (DKIM/SPF/DMARC):** Production push credentials and authenticated sender domain for `BUYER` / `AGENCY` invoices.
