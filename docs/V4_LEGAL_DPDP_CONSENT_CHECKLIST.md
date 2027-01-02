# AtithiOps V4 — Legal & DPDP Consent Readiness Checklist (`dpdp-2026.1`)

> **Policy Version:** `dpdp-2026.1` · **DPO / Grievance Contact:** `TBD_LEGAL_SIGN_OFF` · **Status:** **`PENDING_LEGAL_SIGN_OFF`**

| Check ID | Control | Verification Standard | Status |
| --- | --- | --- | --- |
| **DPDP-01** | Itemized Notice (`en/te/hi/ta/kn`) | Plain-language `dpdp-2026.1` notices (`ta`/`kn` require `PENDING_NATIVE_QA`) | `PENDING_LEGAL_SIGN_OFF` |
| **DPDP-02** | Purpose-Bound Consent & Withdrawal | `409 CONSENT_REQUIRED` when withdrawn; equal ease of withdrawal | `PENDING_LEGAL_SIGN_OFF` |
| **DPDP-03** | Purpose Limitation & Zero Wallet | Offline IndexedDB holds `CLOCK_QR` (`v3`) only; purged on sync/logout | `PENDING_LEGAL_SIGN_OFF` |
| **DPDP-04** | Coarse Gate Zones Only | Zero exact GPS; `M3 k >= 5` bands on analytics | `PENDING_LEGAL_SIGN_OFF` |
| **DPDP-05** | `display_name` Stripped | Absent from session list API & client schema on release SHA | `PENDING_LEGAL_SIGN_OFF` |
| **DPDP-06** | Masked Aadhaar / PAN / UAN | Pre-masked IDs & SHA-256 `phone_hash` only; zero raw UIDAI | `PENDING_LEGAL_SIGN_OFF` |

## Data-Copy, Erasure & Breach SLAs (`TBD_LEGAL_SIGN_OFF`)
- **Data-Copy (`EXPORT`):** Ack `<= 24h`, delivery `<= 7 business days`.
- **Erasure (`ERASURE`):** Ack `<= 24h`, terminal decision `<= 15 business days` (`409` on legal hold / statutory retention; `Maker != Checker` + `X-MFA-Step-Up`).
- **Retention Schedule (`5–8 FY` GST/PF/ESIC/PoSH):** `TBD_LEGAL_SIGN_OFF`.
- **Breach / CERT-In / DPDP Board Notice:** `TBD_LEGAL_SIGN_OFF`.
